// Webhook público de YCloud (BSP de WhatsApp) -- recibe
// `whatsapp.inbound_message.received` para bots conectados vía
// WhatsApp Business App Coexistence (ver routes/saas/ycloudRoutes.js).
//
// Firma confirmada contra docs.ycloud.com (24 agosto 2026): header
// `YCloud-Signature: t={timestamp},s={signature}`, HMAC-SHA256 sobre
// `{timestamp}.{rawBody}`. Fail-closed en producción sin secreto
// configurado -- mismo patrón ya aplicado a Kakao/Telnyx/QQ/Discord en
// la auditoría STRIDE (sección 89 de CLAUDE.md).
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { logError } = require('../utils/logger');
const { resolveInstanceId } = require('../services/webhookBroker');
const messageRouterModule = require('../services/messageRouter');

function verifyYcloudSignature(req) {
    const secret = process.env.YCLOUD_WEBHOOK_SECRET;
    if (!secret) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[YCloud Webhook] YCLOUD_WEBHOOK_SECRET no configurado -- rechazando en producción.');
            return false;
        }
        console.warn('[YCloud Webhook] YCLOUD_WEBHOOK_SECRET no configurado -- verificación salteada (solo fuera de producción).');
        return true;
    }

    const header = req.headers['ycloud-signature'] || '';
    const parts = header.split(',').reduce((acc, part) => {
        const [key, value] = part.split('=');
        if (key && value !== undefined) acc[key.trim()] = value.trim();
        return acc;
    }, {});
    const { t: timestamp, s: signature } = parts;
    if (!timestamp || !signature) {
        console.warn('[YCloud Webhook] Firma ausente o con formato inválido -- rechazando');
        return false;
    }

    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
    const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

    try {
        return crypto.timingSafeEqual(
            Buffer.from(signature.padEnd(expected.length, '0')),
            Buffer.from(expected)
        );
    } catch (e) {
        console.warn('[YCloud Webhook] Error verificando firma:', e.message);
        return false;
    }
}

router.post('/', async (req, res) => {
    if (!verifyYcloudSignature(req)) {
        return res.status(403).json({ error: 'Invalid signature' });
    }

    try {
        const event = req.body || {};
        if (event.type === 'whatsapp.inbound_message.received') {
            const msg = event.whatsappInboundMessage || {};
            const wabaId = msg.wabaId;
            const from = msg.from;

            // Gap real de documentación (no confirmado 100% en público, ver
            // plan): el texto podría venir en text.body u otra forma según
            // el tipo de mensaje -- fallback defensivo, con log si no se
            // encuentra nada para poder ajustar con el primer caso real.
            const text = msg.text?.body || msg.body || null;

            if (!wabaId || !from) {
                console.warn('[YCloud Webhook] Evento sin wabaId/from, se ignora:', JSON.stringify(event).slice(0, 500));
            } else if (msg.type && msg.type !== 'text') {
                console.warn(`[YCloud Webhook] Tipo de mensaje '${msg.type}' sin manejar todavía, se ignora.`);
            } else if (!text) {
                console.warn('[YCloud Webhook] Mensaje de texto sin body reconocible -- confirmar shape real:', JSON.stringify(msg).slice(0, 500));
            } else {
                const instanceId = await resolveInstanceId('ycloud', wabaId) || 'multi_ycloud_default';
                const stdMessage = messageRouterModule.createStandardizedMessage(
                    'ycloud',
                    from,
                    text,
                    { instanceId, wabaId, messageId: msg.wamid || msg.id }
                );
                await messageRouterModule.handleIncomingMessage(stdMessage);
            }
        }
    } catch (e) {
        logError('[YCloud Webhook] Error procesando evento', e);
    }

    // YCloud espera un ack rápido -- misma convención que el resto de los
    // webhooks de este proyecto.
    res.status(200).json({ received: true });
});

module.exports = router;

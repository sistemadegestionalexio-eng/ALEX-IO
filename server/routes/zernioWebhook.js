/**
 * Webhook público de Zernio (BSP unificado WhatsApp/Instagram/Facebook) --
 * recibe `message.received` para cualquier plataforma conectada vía
 * routes/saas/zernioConnectAdmin.js.
 *
 * Firma confirmada contra el spec real de Zernio (29 agosto 2026): header
 * `X-Zernio-Signature`, HMAC-SHA256 sobre el body crudo (sin timestamp, a
 * diferencia de YCloud/Telnyx). Fail-closed en producción sin secreto
 * configurado -- mismo patrón ya aplicado a Kakao/Telnyx/QQ/Discord/YCloud
 * en la auditoría STRIDE (sección 89 de CLAUDE.md).
 *
 * Un solo webhook para las 3 plataformas: el `platform` real viene en
 * `message.platform` de cada evento, y el tenant se resuelve por
 * `account.accountId` contra `whatsapp_sessions.provider = 'zernio_' + platform`
 * (ver webhookBroker.resolveInstanceId -- sin alias configurado, matchea
 * exacto por ese provider string).
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { logError } = require('../utils/logger');
const { resolveInstanceId } = require('../services/webhookBroker');
const messageRouterModule = require('../services/messageRouter');

function verifyZernioSignature(req) {
    const secret = process.env.ZERNIO_WEBHOOK_SECRET;
    if (!secret) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[ZERNIO Webhook] ZERNIO_WEBHOOK_SECRET no configurado -- rechazando en producción.');
            return false;
        }
        console.warn('[ZERNIO Webhook] ZERNIO_WEBHOOK_SECRET no configurado -- verificación salteada (solo fuera de producción).');
        return true;
    }

    const signature = req.headers['x-zernio-signature'];
    if (!signature) {
        console.warn('[ZERNIO Webhook] Firma ausente -- rechazando');
        return false;
    }

    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    try {
        return crypto.timingSafeEqual(
            Buffer.from(String(signature).padEnd(expected.length, '0')),
            Buffer.from(expected)
        );
    } catch (e) {
        console.warn('[ZERNIO Webhook] Error verificando firma:', e.message);
        return false;
    }
}

router.post('/', async (req, res) => {
    if (!verifyZernioSignature(req)) {
        return res.status(403).json({ error: 'Invalid signature' });
    }

    try {
        const event = req.body || {};

        if (event.event === 'message.received') {
            const msg = event.message || {};
            const account = event.account || {};
            const accountId = account.accountId || account.id;
            const platform = msg.platform; // 'whatsapp' | 'instagram' | 'facebook'
            const senderId = msg.sender?.id;
            const text = msg.text;

            if (msg.direction === 'outgoing') {
                // Eco de un mensaje que nosotros mismos mandamos (o mandado
                // desde la app nativa en un número de WhatsApp Coexistence)
                // -- se ignora, mismo criterio que is_echo en Instagram/Messenger.
            } else if (!accountId || !platform || !senderId) {
                console.warn('[ZERNIO Webhook] Evento sin accountId/platform/sender, se ignora:', JSON.stringify(event).slice(0, 500));
            } else if (!text) {
                console.warn(`[ZERNIO Webhook] Mensaje sin texto (adjunto/reacción/interactivo) en ${platform}, se ignora por ahora:`, JSON.stringify(msg).slice(0, 300));
            } else {
                const instanceId = await resolveInstanceId(`zernio_${platform}`, accountId) || `multi_zernio_${platform}_default`;
                const stdMessage = messageRouterModule.createStandardizedMessage(
                    platform,
                    senderId,
                    text,
                    { instanceId, zernioAccountId: accountId, zernioConversationId: msg.conversationId, messageId: msg.platformMessageId || msg.id }
                );
                await messageRouterModule.handleIncomingMessage(stdMessage);
            }
        }
    } catch (e) {
        logError('[ZERNIO Webhook] Error procesando evento', e);
    }

    // Zernio espera un ack rápido -- misma convención que el resto de los
    // webhooks de este proyecto.
    res.status(200).json({ received: true });
});

module.exports = router;

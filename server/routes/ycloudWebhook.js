// Webhook público de YCloud (BSP de WhatsApp) -- recibe
// `whatsapp.inbound_message.received` para bots conectados vía
// WhatsApp Business App Coexistence (ver routes/saas/ycloudRoutes.js).
//
// Firma confirmada contra docs.ycloud.com (24 agosto 2026): header
// `YCloud-Signature: t={timestamp},s={signature}`, HMAC-SHA256 sobre
// `{timestamp}.{rawBody}`. Fail-closed en producción sin secreto
// configurado -- mismo patrón ya aplicado a Kakao/Telnyx/QQ/Discord en
// la auditoría STRIDE (sección 89 de CLAUDE.md).
//
// YCloud BYO (12 dic 2026, docs/PENDIENTES-ALEXIO.md punto 0): esta ruta
// atiende DOS casos sobre el mismo router:
//   POST /                -- modo `plataforma` (comportamiento de siempre):
//                             un solo secreto global, resuelve el comercio
//                             por wabaId.
//   POST /:tenantToken     -- modo `propia`: cada comercio trae su propia
//                             cuenta de YCloud y pega ESTA URL (con SU
//                             token) en el panel de webhooks de SU cuenta.
//                             Se resuelve el comercio por el token ANTES
//                             de verificar la firma (mismo criterio que
//                             ZN1 en zernioConnect.js): un token
//                             desconocido nunca llega a mirar una firma --
//                             404 directo, para no darle a un atacante
//                             señal de "existe pero la firma está mal" vs
//                             "no existe".
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { logError } = require('../utils/logger');
const { resolveInstanceId } = require('../services/webhookBroker');
const messageRouterModule = require('../services/messageRouter');
const { supabase, isSupabaseEnabled } = require('../services/supabaseClient');
const { decrypt } = require('../utils/encryptionHelper');

function verifySignatureWithSecret(req, secret) {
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
    return verifySignatureWithSecret(req, secret);
}

/**
 * Parsea y procesa un evento de YCloud ya verificado. Compartido entre
 * el webhook global (modo plataforma) y el de por-comercio (modo propia)
 * para no duplicar el parseo del shape del evento.
 *
 * @param {Object} event
 * @param {string|null} knownInstanceId - si ya se resolvió el comercio
 *   (modo propia, por el token), se usa directo en vez de resolver por
 *   wabaId.
 */
async function processYcloudInboundEvent(event, knownInstanceId = null) {
    if (event.type !== 'whatsapp.inbound_message.received') return;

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
        return;
    }
    if (msg.type && msg.type !== 'text') {
        console.warn(`[YCloud Webhook] Tipo de mensaje '${msg.type}' sin manejar todavía, se ignora.`);
        return;
    }
    if (!text) {
        console.warn('[YCloud Webhook] Mensaje de texto sin body reconocible -- confirmar shape real:', JSON.stringify(msg).slice(0, 500));
        return;
    }

    const instanceId = knownInstanceId || await resolveInstanceId('ycloud', wabaId) || 'multi_ycloud_default';

    // Saldo prepago (decisión 2 del dueño, 12 dic 2026): si este tenant
    // tiene la wallet habilitada (modo plataforma, opt-in explícito por
    // SUPERADMIN) y no le queda saldo, no se procesa el mensaje entrante.
    // Para cualquier otro tenant (propia, o plataforma sin wallet
    // habilitada) esto no hace nada -- ver ycloudWalletService.js.
    const { debitForMessageIfEnabled } = require('../services/ycloudWalletService');
    const allowed = await debitForMessageIfEnabled(instanceId, 'inbound');
    if (!allowed) {
        console.warn(`[YCloud Webhook] Sin saldo de wallet para ${instanceId} -- mensaje entrante no procesado.`);
        return;
    }

    const stdMessage = messageRouterModule.createStandardizedMessage(
        'ycloud',
        from,
        text,
        { instanceId, wabaId, messageId: msg.wamid || msg.id }
    );
    await messageRouterModule.handleIncomingMessage(stdMessage);
}

// Modo plataforma: un solo secreto global, resuelve por wabaId.
router.post('/', async (req, res) => {
    if (!verifyYcloudSignature(req)) {
        return res.status(403).json({ error: 'Invalid signature' });
    }

    try {
        await processYcloudInboundEvent(req.body || {});
    } catch (e) {
        logError('[YCloud Webhook] Error procesando evento', e);
    }

    // YCloud espera un ack rápido -- misma convención que el resto de los
    // webhooks de este proyecto.
    res.status(200).json({ received: true });
});

// Modo propia: resolver el comercio por el token ANTES de tocar la firma.
router.post('/:tenantToken', async (req, res) => {
    const { tenantToken } = req.params;

    if (!isSupabaseEnabled) {
        return res.status(404).json({ error: 'Not found' });
    }

    let session = null;
    try {
        const { data } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id, credentials_encrypted')
            .eq('provider', 'ycloud')
            .eq('ycloud_mode', 'propia')
            .eq('ycloud_webhook_token', tenantToken)
            .maybeSingle();
        session = data;
    } catch (e) {
        logError('[YCloud Webhook propia] Error resolviendo el token', e);
    }

    // Fail-closed: token desconocido -> 404 sin siquiera intentar leer una
    // firma. No hay diferencia observable entre "no existe" y "error
    // interno" -- ambos dan el mismo 404, para no filtrar cuáles tokens
    // son válidos por timing ni por el código de respuesta.
    if (!session) {
        return res.status(404).json({ error: 'Not found' });
    }

    let credentials;
    try {
        credentials = JSON.parse(decrypt(session.credentials_encrypted));
    } catch (e) {
        logError('[YCloud Webhook propia] Error desencriptando credenciales', e);
        return res.status(404).json({ error: 'Not found' });
    }

    if (!credentials?.webhookSecret || !verifySignatureWithSecret(req, credentials.webhookSecret)) {
        return res.status(401).json({ error: 'Invalid signature' });
    }

    try {
        await processYcloudInboundEvent(req.body || {}, session.instance_id);
    } catch (e) {
        logError('[YCloud Webhook propia] Error procesando evento', e);
    }

    res.status(200).json({ received: true });
});

module.exports = router;

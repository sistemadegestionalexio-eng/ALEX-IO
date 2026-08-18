/**
 * server/routes/telnyxCallWebhook.js
 *
 * Webhook de eventos de llamada de Telnyx (call.initiated / call.answered
 * / call.hangup), separado del webhook de SMS existente
 * (telnyxWebhook.js) porque son dos productos distintos de Telnyx (Voice
 * vs Messaging) aunque comparten cuenta. Mismo patrón de verificación de
 * firma ed25519 que telnyxWebhook.js -- no se inventó un esquema nuevo.
 */

const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const { handleTelnyxCallEvent } = require('../services/whatsappCallingService');
const { verifyTelnyxSignature } = require('../utils/telnyxSignature');

router.post('/', async (req, res) => {
    const sig = req.headers['telnyx-signature-ed25519'];
    const ts = req.headers['telnyx-timestamp'];
    const pub = process.env.TELNYX_PUBLIC_KEY;
    // 31 jul 2026 (auditoría STRIDE): sin TELNYX_PUBLIC_KEY, antes se
    // saltaba la verificación entera en vez de rechazar.
    // 17 agosto 2026: además, `crypto.createVerify('ed25519')` (usado acá
    // abajo hasta este fix) NUNCA verifica de verdad -- Node tira "Invalid
    // digest" siempre, incluso con una firma real y válida. Ver
    // utils/telnyxSignature.js para el detalle completo -- este bug
    // rechazaba con 403 CUALQUIER webhook real de Telnyx, no solo los
    // falsos, desde que se escribió este archivo.
    if (!pub) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[TelnyxCall] TELNYX_PUBLIC_KEY no configurada -- rechazando webhook en producción.');
            return res.sendStatus(403);
        }
        console.warn('[TelnyxCall] TELNYX_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).');
    } else {
        const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
        const result = verifyTelnyxSignature({ signature: sig, timestamp: ts, rawBody, publicKeyBase64: pub });
        if (!result.ok) {
            console.warn('[TelnyxCall] Firma inválida o ausente — rechazando:', result.reason);
            return res.sendStatus(403);
        }
    }

    res.status(200).send('OK');

    try {
        const eventType = req.body?.data?.event_type;
        const payload = req.body?.data?.payload;
        if (!eventType || !payload) return;

        if (!['call.initiated', 'call.answered', 'call.hangup'].includes(eventType)) {
            return; // otros eventos (machine detection, etc.) no aplican a WhatsApp Calling todavía
        }

        logInfo(`[TelnyxCall] Evento ${eventType} para call_control_id=${payload.call_control_id}`);
        await handleTelnyxCallEvent(eventType, payload);
    } catch (e) {
        logError(`[TelnyxCall Webhook Error] ${e.message}`, e.stack);
    }
});

module.exports = router;

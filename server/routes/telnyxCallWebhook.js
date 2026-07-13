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

router.post('/', async (req, res) => {
    const crypto = require('crypto');
    const sig = req.headers['telnyx-signature-ed25519'];
    const ts = req.headers['telnyx-timestamp'];
    const pub = process.env.TELNYX_PUBLIC_KEY;
    if (pub) {
        if (!sig || !ts) {
            console.warn('[TelnyxCall] Firma ausente — rechazando request');
            return res.sendStatus(403);
        }
        try {
            const msg = `${ts}|${JSON.stringify(req.body)}`;
            const ok = crypto.createVerify('ed25519').update(msg).verify(pub, sig, 'base64');
            if (!ok) {
                console.warn('[TelnyxCall] Firma inválida — rechazando');
                return res.sendStatus(403);
            }
        } catch (e) {
            console.warn('[TelnyxCall] Error verificando firma:', e.message);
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

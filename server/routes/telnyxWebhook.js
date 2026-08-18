const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const messageRouter = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');

const { verifyTelnyxSignature } = require('../utils/telnyxSignature');

// POST /: recibe webhooks de Telnyx
router.post('/', async (req, res) => {
    const sig  = req.headers['telnyx-signature-ed25519'];
    const ts   = req.headers['telnyx-timestamp'];
    const pub  = process.env.TELNYX_PUBLIC_KEY;
    // 31 jul 2026 (auditoría STRIDE): antes, sin TELNYX_PUBLIC_KEY
    // configurada, la verificación se saltaba por completo (mismo patrón
    // fail-open ya corregido para Telegram/360dialog/MercadoPago/Email).
    if (!pub) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[Telnyx] TELNYX_PUBLIC_KEY no configurada -- rechazando webhook en producción.');
            return res.sendStatus(403);
        }
        console.warn('[Telnyx] TELNYX_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).');
    } else {
        // 17 agosto 2026: `crypto.createVerify('ed25519')` (el patrón viejo
        // acá) NUNCA verifica de verdad -- Node tira "Invalid digest"
        // siempre, incluso con una firma real y válida (Ed25519 es
        // PureEdDSA, no soporta la API de digest incremental). Esto
        // rechazaba con 403 CUALQUIER webhook real de Telnyx, no solo los
        // falsos. Ver utils/telnyxSignature.js para el detalle completo y
        // la reproducción que lo confirmó.
        const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
        const result = verifyTelnyxSignature({ signature: sig, timestamp: ts, rawBody, publicKeyBase64: pub });
        if (!result.ok) {
            console.warn('[Telnyx] Firma inválida o ausente — rechazando:', result.reason);
            return res.sendStatus(403);
        }
    }

    // Responder 200 OK inmediatamente
    res.status(200).send('OK');

    try {
        const body = req.body;
        const data = body.data;

        if (!data || data.event_type !== 'message.received') {
            return;
        }

        const payload = data.payload;
        const fromNumber = payload.from?.phone_number;
        const text = payload.text || '';
        const toNumber = payload.to?.[0]?.phone_number;

        if (!fromNumber || !toNumber) return;

        logInfo(`[Telnyx] Recibido SMS de ${fromNumber} hacia ${toNumber}`);

        // Buscar el bot por número de destino (toNumber)
        const { data: botData, error } = await supabase
            .from('bots')
            .select('tenant_id, id, config')
            .eq('provider', 'telnyx')
            .eq('telnyx_phone_number', toNumber)
            .single();

        if (error || !botData) {
            logError(`[Telnyx] Bot no encontrado para el número: ${toNumber}`);
            return;
        }

        const tenantId = botData.tenant_id;
        const instanceId = botData.id;

        // Verificar límites
        const limitCheck = await checkMessageLimit(tenantId);
        if (limitCheck && limitCheck.limitReached) {
            logInfo(`[Telnyx] Límite de mensajes alcanzado para tenant ${tenantId}`);
            return;
        }

        // Construir payload para MessageRouter
        const normalizedPayload = {
            id: data.id,
            timestamp: new Date(data.occurred_at).getTime() || Date.now(),
            text: text,
            sender: {
                id: fromNumber,
                name: fromNumber, // En SMS no solemos tener el nombre
                phone: fromNumber,
                isGroup: false
            },
            context: {
                tenantId: tenantId,
                instanceId: instanceId,
                platform: 'telnyx'
            }
        };

        // Procesar mensaje con el cerebro IA
        await messageRouter.processIncomingMessage(normalizedPayload);

        // Guardar en log general (opcional)
        await supabase.from('messages').insert({
            tenant_id: tenantId,
            session_id: fromNumber,
            content: text,
            role: 'user',
            platform: 'telnyx',
            metadata: { message_id: data.id, to_number: toNumber }
        });

    } catch (e) {
        logError(`[Telnyx Webhook Error] ${e.message}`, e.stack);
    }
});

module.exports = router;

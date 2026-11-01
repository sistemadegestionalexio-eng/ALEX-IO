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

        // 1 nov 2026: BUG REAL encontrado y corregido -- esta ruta nunca
        // procesó un mensaje real en producción. Dos problemas de fondo:
        // (1) la query de abajo filtraba por `bots.provider`/`config`, dos
        // columnas que NO existen en la tabla `bots` (confirmado con
        // `information_schema`), así que SIEMPRE tiraba error y cortaba acá
        // -- ningún SMS/WhatsApp entrante llegó jamás a `messageRouter`. (2)
        // el payload armado para `messageRouter.processIncomingMessage` no
        // tenía la forma que esa función realmente lee (`platform`,
        // `senderId`, `text`, `metadata.instanceId` -- planos, no anidados
        // en `sender`/`context`), así que aunque el bot se hubiera
        // encontrado, `instanceId` habría llegado `undefined`.
        //
        // Telnyx manda SMS y WhatsApp por el MISMO webhook unificado de
        // mensajería -- no hay un endpoint separado por canal. No se
        // encontró un campo documentado oficial que distinga ambos en este
        // evento (`payload.type` sí está documentado para SMS/MMS como
        // 'SMS'/'MMS'); todo lo que NO sea 'SMS'/'MMS' en una cuenta que
        // solo tiene estos dos canales configurados en este número tiene
        // que ser WhatsApp -- heurística razonable pero no 100% confirmada
        // contra un payload real todavía (pendiente: revisar
        // `messages.metadata.raw_type` en la tabla `messages` tras el
        // primer WhatsApp entrante real para confirmar o ajustar esto).
        const rawType = String(payload.type || '').toUpperCase();
        const isWhatsApp = rawType !== 'SMS' && rawType !== 'MMS';

        // Dos bots/sesiones separados para el mismo número físico
        // (+13072068090) -- uno por canal, porque cada uno necesita un
        // adapter de SALIDA distinto (`telnyx` vs `telnyx_whatsapp`,
        // resuelto por `whatsapp_sessions.provider` vía `instanceId`) y
        // `loadInstanceConfig()` usa el mismo `instanceId` para resolver
        // tanto el prompt (`bots.id`) como el provider
        // (`whatsapp_sessions.instance_id`) -- no puede ser un solo valor
        // para los dos canales a la vez. IDs fijos porque este webhook es
        // específico de este único número, no genérico multi-tenant.
        const tenantId = '3c7c45b2-337c-4bb9-9048-6ded5d969238';
        const instanceId = isWhatsApp
            ? '86c4c41f-9f71-44ad-877b-b251f7f5a552'  // telnyx_whatsapp
            : '7fb9aeba-1f3a-4fdd-afaa-81d27aedb7f9'; // telnyx (SMS)
        const platform = isWhatsApp ? 'telnyx_whatsapp' : 'telnyx';

        logInfo(`[Telnyx] Recibido ${platform} de ${fromNumber} hacia ${toNumber} (payload.type=${payload.type || 'n/d'})`);

        // Verificar límites
        const limitCheck = await checkMessageLimit(tenantId);
        if (limitCheck && limitCheck.limitReached) {
            logInfo(`[Telnyx] Límite de mensajes alcanzado para tenant ${tenantId}`);
            return;
        }

        // Construir payload para MessageRouter -- forma plana real que
        // `handleIncomingMessage`/`processMessageWithAI` leen
        // (platform/senderId/text/metadata.instanceId), no la forma vieja
        // anidada (sender/context) que nunca coincidió con lo que se lee.
        const normalizedPayload = {
            platform,
            senderId: fromNumber,
            text,
            metadata: {
                tenantId,
                instanceId,
                messageId: data.id,
                raw_type: payload.type || null
            },
            timestamp: new Date(data.occurred_at).getTime() || Date.now()
        };

        // Procesar mensaje con el cerebro IA
        await messageRouter.processIncomingMessage(normalizedPayload);

        // Guardar en log general (opcional)
        await supabase.from('messages').insert({
            tenant_id: tenantId,
            session_id: fromNumber,
            content: text,
            role: 'user',
            platform,
            metadata: { message_id: data.id, to_number: toNumber, raw_type: payload.type || null }
        });

    } catch (e) {
        logError(`[Telnyx Webhook Error] ${e.message}`, e.stack);
    }
});

module.exports = router;

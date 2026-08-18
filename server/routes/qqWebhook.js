const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const messageRouter = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');
const { verifyEd25519 } = require('../utils/ed25519Verify');

// 17 agosto 2026: `createVerify('ed25519')` (el patrón viejo acá) NUNCA
// verifica de verdad -- Node tira "Invalid digest" siempre, incluso con
// una firma real y válida (confirmado con una reproducción real y
// aislada, ver utils/ed25519Verify.js). QQ está deprioritizado (sección
// 72, CLAUDE.md) así que esto no se probó contra una key real de QQ --
// se corrige la técnica (que antes garantizaba el rechazo de TODO,
// firmas válidas incluidas) pero el formato exacto de `publicKey` que
// entrega la Q Open Platform (¿32 bytes raw hex, como asume `raw32Hex`
// abajo? ¿PEM?) queda pendiente de confirmar antes de activar este canal
// en serio.
function verifyQQSignature(body, signature, publicKey) {
    if (!signature || !publicKey) return false;
    try {
        const message = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
        const sigBuf = Buffer.from(signature, 'hex');
        const rawPub = Buffer.from(publicKey, 'hex');
        return verifyEd25519(message, sigBuf, rawPub);
    } catch {
        return false;
    }
}

// GET / — verificación inicial de Tencent
router.get('/:appId?', (req, res) => {
    const { challenge } = req.query;
    if (challenge) {
        // Tencent espera el challenge de vuelta en JSON o plain text
        return res.json({ plain: challenge });
    }
    res.sendStatus(200);
});

// POST /: recibe webhooks de QQ
// Para multi-tenant pasamos el botId o appId en la ruta o lo buscamos en BD
router.post('/:appId?', async (req, res) => {
    // QQ Webhooks (OpenAPI) require responding 200 OK fast
    res.status(200).send({ code: 0, message: "success" });

    try {
        const body = req.body;
        const signature = req.headers['x-signature-ed25519'];

        // --- Verificar Firma Ed25519 de Tencent ---
        // 31 jul 2026 (auditoría STRIDE): mismo patrón fail-open ya
        // corregido para Telegram/360dialog/MercadoPago/Email (secciones
        // 21/58/61) -- sin QQ_APP_PUBLIC_KEY, la verificación se saltaba
        // por completo en vez de rechazar. En producción, sin la key
        // configurada, se rechaza -- no se procesa un mensaje sin poder
        // confirmar que viene de verdad de Tencent.
        const QQ_PUBLIC_KEY = process.env.QQ_APP_PUBLIC_KEY;
        if (!QQ_PUBLIC_KEY) {
            if (process.env.NODE_ENV === 'production') {
                console.warn('[QQ] QQ_APP_PUBLIC_KEY no configurada -- rechazando webhook en producción.');
                return;
            }
            console.warn('[QQ] QQ_APP_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).');
        } else {
            const isValid = verifyQQSignature(req.rawBody || body, signature, QQ_PUBLIC_KEY);
            if (!isValid) {
                console.warn('[QQ] Invalid Ed25519 Signature. Ignorando mensaje.');
                return; // Silently drop since we already 200 OK'd
            }
        }

        const appId = req.params.appId;

        if (!body.t || !body.d) {
            return;
        }

        // Filtramos eventos de C2C (Client to Client) y Grupos si el bot es @mencionado
        if (body.t !== 'C2C_MESSAGE_CREATE' && body.t !== 'GROUP_AT_MESSAGE_CREATE') {
            return;
        }

        const d = body.d;
        const text = d.content || '';
        // ID del mensaje original, vital para poder responder
        const msgId = d.id;
        // User OpenID (C2C) o Author ID (Group)
        const authorId = d.author?.user_openid || d.author?.id; 

        if (!authorId) return;

        logInfo(`[QQ] Recibido evento ${body.t} de ${authorId}: ${text}`);

        // Buscamos el bot en la base de datos por AppId.
        // 31 jul 2026 (auditoría STRIDE): sin appId en la URL, esto caía a
        // `.limit(1)` -- literalmente cualquier bot con provider='qq' que
        // existiera, sin importar el tenant real del mensaje. Cruzaba
        // tenants sin ningún control. Sin appId real, no hay forma segura
        // de saber a qué tenant pertenece el mensaje -- se descarta.
        if (!appId) {
            logError('[QQ] Webhook sin appId en la URL -- no se puede resolver el tenant de forma segura, descartado.');
            return;
        }
        const { data: botData, error } = await supabase
            .from('bots')
            .select('tenant_id, id, config')
            .eq('provider', 'qq')
            .eq('id', appId)
            .single();

        if (error || !botData) {
            logError(`[QQ] Bot no encontrado para webhook.`);
            return;
        }

        const tenantId = botData.tenant_id;
        const instanceId = botData.id;

        const limitCheck = await checkMessageLimit(tenantId);
        if (limitCheck && limitCheck.limitReached) {
            logInfo(`[QQ] Límite alcanzado para tenant ${tenantId}`);
            return;
        }

        // Construir payload
        const normalizedPayload = {
            id: msgId,
            timestamp: d.timestamp ? new Date(d.timestamp).getTime() : Date.now(),
            text: text,
            sender: {
                id: authorId,
                name: d.author?.username || 'QQ User',
                phone: authorId,
                isGroup: body.t === 'GROUP_AT_MESSAGE_CREATE'
            },
            context: {
                tenantId: tenantId,
                instanceId: instanceId,
                platform: 'qq',
                qqMsgId: msgId // Parametro especial para que el adapter sepa que es reply
            }
        };

        // Procesar en background
        await messageRouter.processIncomingMessage(normalizedPayload);

        await supabase.from('messages').insert({
            tenant_id: tenantId,
            session_id: authorId,
            content: text,
            role: 'user',
            platform: 'qq',
            metadata: { message_id: msgId }
        });

    } catch (e) {
        logError(`[QQ Webhook Error] ${e.message}`, e.stack);
    }
});

module.exports = router;

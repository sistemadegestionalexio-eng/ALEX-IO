const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const messageRouter = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');
const { createVerify } = require('crypto');

function verifyQQSignature(body, signature, publicKey) {
    if (!signature || !publicKey) return false;
    try {
        const verify = createVerify('ed25519');
        verify.update(Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)));
        return verify.verify(publicKey, signature, 'hex');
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

        // --- TAREA 6: Verificar Firma Ed25519 de Tencent ---
        const QQ_PUBLIC_KEY = process.env.QQ_APP_PUBLIC_KEY; 
        if (QQ_PUBLIC_KEY) {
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

        // Buscamos el bot en la base de datos por AppId
        let botQuery = supabase.from('bots').select('tenant_id, id, config').eq('provider', 'qq');
        if (appId) {
            botQuery = botQuery.eq('id', appId);
        } else {
            botQuery = botQuery.limit(1);
        }

        const { data: botData, error } = await botQuery.single();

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

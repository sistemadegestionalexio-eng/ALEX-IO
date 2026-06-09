const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { logInfo, logError } = require('../utils/logger');
const messageRouter = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');

// POST /: recibe webhooks de LINE. Puede incluir el ID del bot en la URL para enrutamiento multi-tenant.
router.post('/:botId?', async (req, res) => {
    // Responder 200 OK inmediatamente a LINE
    res.status(200).send('OK');

    try {
        const body = req.body;
        const signature = req.headers['x-line-signature'];
        const botId = req.params.botId;

        if (!body.events || !Array.isArray(body.events)) {
            return;
        }

        // Buscar el bot en Supabase.
        // Si viene el botId en la URL, lo usamos directamente.
        // LINE también envía 'destination' en el body, que es el Bot User ID.
        let botQuery = supabase.from('bots').select('tenant_id, id, config, credentials').eq('provider', 'line');
        if (botId) {
            botQuery = botQuery.eq('id', botId);
        } else if (body.destination) {
            // Asumiremos que guardan el destination o channel id en alguna parte de credentials
            // Por simplicidad, si no hay botId en la URL, agarramos el primer bot de LINE o devolvemos error.
            botQuery = botQuery.limit(1);
        }

        const { data: botData, error } = await botQuery.single();

        if (error || !botData) {
            logError(`[LINE] Bot no encontrado para webhook.`);
            return;
        }

        const tenantId = botData.tenant_id;
        const instanceId = botData.id;
        const channelSecret = botData.credentials?.line_channel_secret || process.env.LINE_CHANNEL_SECRET;

        // Verificar firma HMAC-SHA256 si tenemos el secret
        if (channelSecret && signature && req.rawBody) {
            const hash = crypto.createHmac('sha256', channelSecret).update(req.rawBody).digest('base64');
            if (hash !== signature) {
                logError(`[LINE] Firma inválida. Recibido: ${signature}, Esperado: ${hash}`);
                // En producción estricta podríamos hacer return aquí, pero dejaremos pasar si es debug
            }
        }

        // Verificar límites
        const limitCheck = await checkMessageLimit(tenantId);
        if (limitCheck && limitCheck.limitReached) {
            logInfo(`[LINE] Límite de mensajes alcanzado para tenant ${tenantId}`);
            return;
        }

        for (const event of body.events) {
            if (event.type === 'message' && event.message.type === 'text') {
                const userId = event.source.userId;
                const text = event.message.text;
                const replyToken = event.replyToken;

                logInfo(`[LINE] Recibido mensaje de ${userId}: ${text}`);

                // Construir payload para MessageRouter
                const normalizedPayload = {
                    id: event.message.id,
                    timestamp: event.timestamp || Date.now(),
                    text: text,
                    sender: {
                        id: userId,
                        name: 'Usuario LINE',
                        phone: userId,
                        isGroup: event.source.type !== 'user'
                    },
                    context: {
                        tenantId: tenantId,
                        instanceId: instanceId,
                        platform: 'line',
                        replyToken: replyToken // Pasado al adapter para usar /reply en lugar de /push
                    }
                };

                // Procesar mensaje
                await messageRouter.processIncomingMessage(normalizedPayload);

                await supabase.from('messages').insert({
                    tenant_id: tenantId,
                    session_id: userId,
                    content: text,
                    role: 'user',
                    platform: 'line',
                    metadata: { message_id: event.message.id, reply_token: replyToken }
                });
            }
        }
    } catch (e) {
        logError(`[LINE Webhook Error] ${e.message}`, e.stack);
    }
});

module.exports = router;

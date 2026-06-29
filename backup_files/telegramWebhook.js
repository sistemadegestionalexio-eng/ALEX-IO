const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { logInfo, logError } = require('../utils/logger');
const messageRouter = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');

// POST /set-webhook: registra el webhook en la API de Telegram
router.post('/set-webhook', async (req, res) => {
    const { botToken, webhookUrl } = req.body;
    if (!botToken || !webhookUrl) return res.status(400).json({ error: 'Faltan parámetros' });

    try {
        const axios = require('axios');
        const telegramApi = `https://api.telegram.org/bot${botToken}/setWebhook`;
        const response = await axios.post(telegramApi, {
            url: webhookUrl,
            secret_token: process.env.TELEGRAM_WEBHOOK_SECRET || 'alexio_secret'
        });
        
        if (response.data.ok) {
            res.json({ success: true, description: response.data.description });
        } else {
            res.status(400).json({ error: response.data.description });
        }
    } catch (e) {
        logError(`[Telegram Webhook Error] setWebhook failed: ${e.message}`);
        res.status(500).json({ error: 'Error interno al registrar webhook' });
    }
});

// GET /verify: verifica token de webhook con query param token
router.get('/verify', (req, res) => {
    const token = req.query.token;
    if (token === process.env.TELEGRAM_WEBHOOK_SECRET) {
        return res.status(200).send('OK');
    }
    return res.status(403).send('Forbidden');
});

// POST /:instanceId: recibe updates de Telegram
router.post('/:instanceId', async (req, res) => {
    // 1. Responder 200 OK inmediatamente (Telegram requiere respuesta rápida)
    res.status(200).send('OK');

    const update = req.body;
    
    // Verifica que update.message existe (ignorar edits, reactions)
    if (!update || !update.message) {
        return;
    }

    try {
        const message = update.message;
        const chatId = message.chat.id.toString();
        const text = message.text || message.caption || '';
        const userId = message.from.id.toString();

        logInfo(`[Telegram] Recibido mensaje de ${userId} en chat ${chatId}`);

        const instanceId = req.params.instanceId;

        // Busca el bot en Supabase por instance_id
        let { data: botData, error } = await supabase
            .from('bots')
            .select('tenant_id, id, config')
            .eq('id', instanceId)
            .single();

        // Si no se encuentra por id, buscar por instance_id
        if (error || !botData) {
            const { data: altBot, error: altError } = await supabase
                .from('bots')
                .select('tenant_id, id, config')
                .eq('instance_id', instanceId)
                .single();
            if (altBot) {
                botData = altBot;
            } else {
                logError(`[Telegram] Bot no encontrado para instanceId: ${instanceId}`);
                return;
            }
        }

        const tenantId = botData.tenant_id;

        // Verificar límites
        const limitCheck = await checkMessageLimit(tenantId);
        if (limitCheck && limitCheck.limitReached) {
            logInfo(`[Telegram] Límite de mensajes alcanzado para tenant ${tenantId}`);
            return;
        }

        // Construir payload para MessageRouter
        const normalizedPayload = {
            id: update.update_id.toString(),
            timestamp: message.date * 1000,
            text: text,
            sender: {
                id: userId,
                name: message.from.first_name || 'Usuario',
                phone: userId, // telegram usa ID numérico
                isGroup: message.chat.type !== 'private'
            },
            context: {
                tenantId: tenantId,
                instanceId: instanceId,
                platform: 'telegram',
                replyTo: message.reply_to_message?.message_id
            }
        };

        // Procesar mensaje
        await messageRouter.processIncomingMessage(normalizedPayload);

        // Guardar en tabla messages (el router/brain suele hacerlo, pero lo agregamos por seguridad)
        await supabase.from('messages').insert({
            tenant_id: tenantId,
            session_id: userId,
            content: text,
            role: 'user',
            platform: 'telegram',
            metadata: { message_id: message.message_id, chat_id: chatId }
        });

    } catch (e) {
        logError(`[Telegram Webhook Error] ${e.message}`, e.stack);
    }
});

module.exports = router;

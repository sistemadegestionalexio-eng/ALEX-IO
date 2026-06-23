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
        const text = (message.text || message.caption || '').trim();
        const userId = message.from.id.toString();

        logInfo(`[Telegram] Recibido mensaje de ${userId} en chat ${chatId}`);

        let instanceId = req.params.instanceId;
        let tenantId = null;

        // ============================================================
        // LÓGICA PARA WEBHOOK GLOBAL (OPCIÓN A)
        // ============================================================
        if (instanceId === 'global-alexio' || instanceId === 'global') {
            logInfo(`[Telegram Webhook Global] Procesando mensaje de usuario: ${userId}`);

            // 1. Si es mensaje de inicio con parámetro (/start instance_id)
            if (text.startsWith('/start ')) {
                let param = text.split(' ')[1]?.trim() || '';
                if (param.startsWith('instance_')) {
                    param = param.replace('instance_', '');
                }

                // Verificar si existe la instancia en Supabase
                const { data: botCheck, error: checkErr } = await supabase
                    .from('bots')
                    .select('tenant_id, id')
                    .eq('id', param)
                    .maybeSingle();

                if (botCheck) {
                    instanceId = botCheck.id;
                    tenantId = botCheck.tenant_id;
                    logInfo(`[Telegram Webhook Global] Enlazado cliente ${userId} a bot ${instanceId}`);

                    // Registrar mensaje de configuración inicial para dejar trazabilidad del mapeo
                    await supabase.from('messages').insert({
                        tenant_id: tenantId,
                        instance_id: instanceId,
                        remote_jid: userId,
                        direction: 'INBOUND',
                        message_type: 'text',
                        content: `[Telegram Global Connect] Enlazado con instancia: ${instanceId}`,
                        platform: 'telegram',
                        session_id: userId
                    });
                }
            }

            // 2. Si es un mensaje continuo (o no se pudo resolver con /start), buscar en el historial de mensajes
            if (!tenantId) {
                const { data: lastMsg, error: dbErr } = await supabase
                    .from('messages')
                    .select('instance_id, tenant_id')
                    .eq('session_id', userId)
                    .eq('platform', 'telegram')
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (lastMsg && lastMsg.instance_id) {
                    instanceId = lastMsg.instance_id;
                    tenantId = lastMsg.tenant_id;
                    logInfo(`[Telegram Webhook Global] Resuelto por historial: bot ${instanceId} / tenant ${tenantId}`);
                }
            }

            // 3. Si sigue sin resolverse, guiar al usuario
            if (!tenantId) {
                const botToken = process.env.TELEGRAM_BOT_TOKEN;
                if (botToken) {
                    const axios = require('axios');
                    await axios.post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                        chat_id: chatId,
                        text: '¡Hola! Para comenzar, utiliza el enlace directo que te proporcionó la empresa con la que deseas conversar. ¡Gracias!'
                    }).catch(err => logError(`[Telegram Webhook Global] Error enviando mensaje guía: ${err.message}`));
                } else {
                    logError(`[Telegram Webhook Global] TELEGRAM_BOT_TOKEN no configurado en el servidor.`);
                }
                return; // Detener flujo
            }

        } else {
            // ============================================================
            // WEBHOOK INDIVIDUAL / TENANT-SPECIFIC (MÉTODO TRADICIONAL)
            // ============================================================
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

            tenantId = botData.tenant_id;
            instanceId = botData.id;
        }

        // Verificar límites de mensajes del tenant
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

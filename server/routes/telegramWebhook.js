const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const { supabase } = require('../services/supabaseClient');
const alexBrain    = require('../services/alexBrain');
const { analyzeAndUpdateProfile, getProfile, adaptResponse } = require('../services/inclusiveProfileService');
const { authenticateTenant } = require('../middleware/auth');

router.post('/', async (req, res) => {
    // Responder 200 inmediatamente — Telegram requiere respuesta rápida
    // Si tardamos más de 30s, Telegram reintenta y genera duplicados
    res.sendStatus(200);

    const secret = req.headers['x-telegram-bot-api-secret-token'];
    const expected = process.env.TELEGRAM_WEBHOOK_SECRET;
    if (expected && secret !== expected) {
        console.warn('[Telegram] Secret token inválido — ignorando');
        return;
    }

    const update = req.body;

    // Solo procesar mensajes de texto (ignorar edits, reactions, etc.)
    if (!update?.message?.text) return;

    const { message } = update;
    const chatId    = String(message.chat.id);
    const text      = message.text;
    const userId    = String(message.from?.id || chatId);
    const username  = message.from?.username || null;
    const firstName = message.from?.first_name || '';
    const langCode  = message.from?.language_code || 'es';

    try {
        // 1. Buscar qué bot de ALEX IO atiende este chat
        const botId = req.query.botId;

        let botConfig = null;
        if (botId) {
            const { data: bot } = await supabase
                .from('bots')
                .select('*, users!inner(id, plan, monthly_messages_used, monthly_message_limit)')
                .eq('id', botId)
                .single();
            botConfig = bot;
        } else {
            // Fallback: buscar por chat_id en sesiones previas
            const { data: session } = await supabase
                .from('telegram_sessions')
                .select('bot_id, tenant_id')
                .eq('chat_id', chatId)
                .single();
            if (session) {
                const { data: bot } = await supabase
                    .from('bots')
                    .select('*')
                    .eq('id', session.bot_id)
                    .single();
                botConfig = bot;
            }
        }

        if (!botConfig) {
            console.warn(`[Telegram] No bot found for chatId=${chatId} botId=${botId}`);
            return;
        }

        const tenantId = botConfig.tenant_id;

        // 2. Verificar límite de mensajes del plan
        const user = botConfig.users;
        if (user?.monthly_message_limit > 0 && 
            user?.monthly_messages_used >= user?.monthly_message_limit) {
            await sendTelegramMessage(
                botConfig.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                'Lo siento, el servicio está temporalmente no disponible.'
            );
            return;
        }

        // 3. Upsert sesión de Telegram
        await supabase.from('telegram_sessions').upsert({
            tenant_id:       tenantId,
            bot_id:          botConfig.id,
            chat_id:         chatId,
            chat_type:       message.chat.type || 'private',
            username,
            first_name:      firstName,
            last_name:       message.from?.last_name || null,
            language_code:   langCode,
            last_message_at: new Date().toISOString(),
        }, { onConflict: 'bot_id,chat_id' })
        .then(() => supabase.rpc('increment_telegram_messages', { p_bot_id: botConfig.id, p_chat_id: chatId })
            .catch(() => {}));

        // 4. Detectar perfil de accesibilidad (ALEX Inclusive)
        const accessProfile = await analyzeAndUpdateProfile({
            userIdentifier: `tg_${userId}`,
            tenantId,
            message: text,
        }).catch(() => ({ profile_type: 'standard' }));

        // 5. Obtener historial de la conversación
        const { data: history } = await supabase
            .from('messages')
            .select('role, content')
            .eq('instance_id', botConfig.id)
            .eq('remote_jid', chatId)
            .order('created_at', { ascending: false })
            .limit(10);

        // 6. Llamar a alexBrain
        const result = await alexBrain.generateResponse({
            message: text,
            history: (history || []).reverse().map(m => ({
                role:    m.role,
                content: m.content
            })),
            botConfig: {
                bot_name:     botConfig.name,
                customPrompt: botConfig.prompt,
                prompt:       botConfig.prompt,
                tenantId,
                instanceId:   botConfig.id,
                customerId:   chatId,
                platform:     'telegram',
                personality: {
                    botName:      botConfig.name,
                    systemPrompt: botConfig.prompt,
                }
            }
        });

        const reply = result?.reply || result?.text || result?.response || 
                      'Lo siento, no pude procesar tu mensaje.';

        // 7. Adaptar respuesta según perfil de accesibilidad
        const adapted = adaptResponse(reply, accessProfile);
        const finalText = adapted.text || reply;

        // 8. Guardar mensaje en tabla messages
        await supabase.from('messages').insert([
            {
                instance_id: botConfig.id,
                tenant_id:   tenantId,
                remote_jid:  chatId,
                role:        'user',
                content:     text,
                platform:    'telegram',
                created_at:  new Date().toISOString()
            },
            {
                instance_id: botConfig.id,
                tenant_id:   tenantId,
                remote_jid:  chatId,
                role:        'assistant',
                content:     finalText,
                platform:    'telegram',
                created_at:  new Date().toISOString()
            }
        ]).catch(() => {});

        // 9. Enviar respuesta a Telegram
        // Si hay quick replies (ALEX Inclusive), enviar como botones
        if (adapted.quickReplies?.length > 0) {
            await sendTelegramMessageWithButtons(
                botConfig.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                finalText,
                adapted.quickReplies
            );
        } else {
            await sendTelegramMessage(
                botConfig.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                finalText
            );
        }

        // 10. Incrementar contador de mensajes del tenant (fire and forget)
        supabase.from('users')
            .update({ monthly_messages_used: (user?.monthly_messages_used || 0) + 1 })
            .eq('id', tenantId)
            .then(() => {}).catch(() => {});

    } catch (err) {
        console.error('[Telegram] Error procesando mensaje:', err.message);
    }
});

// Helper: enviar mensaje simple
async function sendTelegramMessage(token, chatId, text) {
    if (!token) return;
    return axios.post(
        `https://api.telegram.org/bot${token}/sendMessage`,
        { chat_id: chatId, text, parse_mode: 'HTML' },
        { timeout: 10000 }
    ).catch(err => console.warn('[Telegram] sendMessage error:', err.message));
}

// Helper: enviar mensaje con botones (para ALEX Inclusive quick replies)
async function sendTelegramMessageWithButtons(token, chatId, text, buttons) {
    if (!token) return;
    return axios.post(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
            chat_id:      chatId,
            text,
            parse_mode:   'HTML',
            reply_markup: {
                keyboard: [buttons.map(b => ({ text: b }))],
                one_time_keyboard: true,
                resize_keyboard:   true,
            }
        },
        { timeout: 10000 }
    ).catch(err => console.warn('[Telegram] sendButtons error:', err.message));
}

// B. Endpoint para registrar webhook de un bot
router.post('/set-webhook', authenticateTenant, async (req, res) => {
    const { botId, botToken } = req.body;
    const tenantId = req.tenant.id;

    if (!botId || !botToken) {
        return res.status(400).json({ error: 'botId y botToken requeridos' });
    }

    try {
        // Verificar que el bot token es válido
        const meRes = await axios.get(
            `https://api.telegram.org/bot${botToken}/getMe`,
            { timeout: 8000 }
        );
        if (!meRes.data?.ok) throw new Error('Token de Telegram inválido');
        
        const botInfo = meRes.data.result;

        // Registrar el webhook con Telegram
        // El webhook incluye botId como query param para saber 
        // qué bot de ALEX IO debe procesar el mensaje
        const webhookUrl = `${process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/api/telegram/webhook?botId=${botId}`;

        const webhookRes = await axios.post(
            `https://api.telegram.org/bot${botToken}/setWebhook`,
            { 
                url:             webhookUrl,
                allowed_updates: ['message'], // solo mensajes de texto
                drop_pending_updates: true    // ignorar mensajes mientras estuvo offline
            },
            { timeout: 10000 }
        );

        if (!webhookRes.data?.ok) {
            throw new Error('No se pudo registrar el webhook con Telegram');
        }

        // Guardar token y estado en la tabla bots
        await supabase.from('bots').update({
            telegram_bot_token:        botToken,
            telegram_bot_username:     botInfo.username,
            telegram_webhook_url:      webhookUrl,
            telegram_webhook_registered: true,
            provider:                  'telegram',
            updated_at:                new Date().toISOString()
        }).eq('id', botId).eq('tenant_id', tenantId);

        console.log(`✅ [Telegram] Webhook registrado para bot @${botInfo.username}`);

        res.json({
            success:      true,
            bot_username: botInfo.username,
            bot_name:     botInfo.first_name,
            webhook_url:  webhookUrl,
        });

    } catch (err) {
        const msg = err.response?.data?.description || err.message;
        console.error('[Telegram] set-webhook error:', msg);
        res.status(500).json({ error: msg });
    }
});

// C. Endpoint para verificar estado del bot
router.get('/bot-status/:botId', authenticateTenant, async (req, res) => {
    const { botId } = req.params;
    const tenantId  = req.tenant.id;

    const { data: bot } = await supabase.from('bots').select(
        'telegram_bot_username, telegram_webhook_registered, telegram_webhook_url'
    ).eq('id', botId).eq('tenant_id', tenantId).single();

    if (!bot) return res.status(404).json({ error: 'Bot no encontrado' });

    res.json({
        connected:   !!bot.telegram_webhook_registered,
        username:    bot.telegram_bot_username,
        webhook_url: bot.telegram_webhook_url,
    });
});

module.exports = router;

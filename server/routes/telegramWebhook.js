const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const { supabase } = require('../services/supabaseClient');
const alexBrain    = require('../services/alexBrain');
const { analyzeAndUpdateProfile, getProfile, adaptResponse } = require('../services/inclusiveProfileService');
const { authenticateTenant } = require('../middleware/auth');
const { redis: redisClient } = require('../services/redisService');
const { verifyChannelStartToken } = require('../utils/channelLinkToken');

function resolveTenantFromStart(startPayload) {
  if (!startPayload) return null;

  let payload = String(startPayload).trim();
  if (payload.includes('start=')) {
    payload = payload.split('start=')[1]?.split('&')[0]?.split(' ')[0] || payload;
  }
  try { payload = decodeURIComponent(payload); } catch (_) {}

  const verified = verifyChannelStartToken(payload, 'telegram');
  if (verified) return verified.tenantId;

  // Legacy: solo se acepta fuera de producción, y nunca se loguea el valor.
  // TODO: remover este bloque completo (opción A) cuando ya no haya links
  // legacy en circulación.
  if (
    process.env.NODE_ENV !== 'production' &&
    /^[0-9a-fA-F-]{36}$/.test(payload)
  ) {
    console.warn('[telegram] legacy unsigned deep link accepted (non-production only)');
    return payload;
  }

  if (/^[0-9a-fA-F-]{36}$/.test(payload)) {
    console.warn('[telegram] legacy unsigned deep link rejected in production policy');
  }

  return null;
}

router.post('/', async (req, res) => {
    // Responder 200 inmediatamente — Telegram requiere respuesta rápida
    // Si tardamos más de 30s, Telegram reintenta y genera duplicados
    res.sendStatus(200);

    const secret = req.headers['x-telegram-bot-api-secret-token'];
    const expected = (process.env.TELEGRAM_WEBHOOK_SECRET || '').replace(/['"]/g, '').trim();
    // 14 julio 2026 (auditoría Codex): si el canal está activo (hay bot
    // token) pero no se configuró el secreto de webhook en producción,
    // antes se aceptaba tráfico sin ninguna validación -- fail-open. Ahora
    // se rechaza (fail-closed) en ese caso.
    if (!expected && process.env.NODE_ENV === 'production' && process.env.TELEGRAM_BOT_TOKEN) {
        console.error('[Telegram] TELEGRAM_WEBHOOK_SECRET no configurado en producción con canal activo — rechazando webhook');
        return;
    }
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

        // PASO 2: Detectar el comando /start con el parámetro del tenant (Deep link)
        let tenantId = null;
        let isStartCommand = false;
        if (text.startsWith('/start') || text.includes('start=')) {
            isStartCommand = true;
            const rawToken = text.includes('start=')
                ? text.split('start=')[1]?.split('&')[0]?.split(' ')[0]
                : text.split(' ')[1];

            if (rawToken) {
                tenantId = resolveTenantFromStart(rawToken);
                if (tenantId && redisClient) {
                    await redisClient.set(`telegram:chat:${chatId}:tenant`, tenantId, 'EX', 60 * 60 * 24 * 30).catch(() => {});
                }
            }
        }

        if (!tenantId && redisClient) {
            tenantId = await redisClient.get(`telegram:chat:${chatId}:tenant`).catch(() => null);
        }

        let botConfig = null;
        if (botId) {
            const { data: bot } = await supabase
                .from('bots')
                .select('*, users!inner(id, plan, monthly_messages_used, monthly_message_limit)')
                .eq('id', botId)
                .single();
            botConfig = bot;
            if (botConfig) tenantId = botConfig.tenant_id;
        } else {
            // Fallback: buscar por chat_id en sesiones previas si no hubo start
            if (!tenantId) {
                const { data: session } = await supabase
                    .from('telegram_sessions')
                    .select('bot_id, tenant_id')
                    .eq('chat_id', chatId)
                    .single();
                if (session) {
                    tenantId = session.tenant_id;
                    if (session.bot_id) {
                        const { data: bot } = await supabase
                            .from('bots')
                            .select('*')
                            .eq('id', session.bot_id)
                            .single();
                        botConfig = bot;
                    }
                }
            }

            // PASO 3: Obtener la personalidad del tenant
            // 29 jul 2026: bug real confirmado -- `.catch()` encadenado
            // directo sobre un query builder de supabase-js no es un método
            // válido hasta que la consulta se resuelve (mismo bug recurrente
            // ya visto y corregido varias veces esta sesión, ej. secciones
            // 37/58/75/77). Acá tiraba un TypeError SÍNCRONO que abortaba
            // toda la función (atrapado por el catch externo, sin mandar
            // NINGUNA respuesta) -- la causa real de "el bot no responde
            // nada" con un /start que sí resolvía el tenant. Además, la
            // columna `bots.provider` no existe (confirmado con una
            // consulta real: "column bots.provider does not exist"), así
            // que esa primera sub-consulta nunca podía funcionar aunque el
            // .catch() no rompiera nada.
            if (!botConfig && tenantId) {
                let activeBot = null;
                try {
                    const anyBotResult = await supabase
                        .from('bots')
                        .select('*')
                        .eq('tenant_id', tenantId)
                        .order('created_at', { ascending: true })
                        .limit(1)
                        .single();
                    if (!anyBotResult.error) activeBot = anyBotResult.data;
                } catch (_) { /* sin bots para este tenant, se sigue al fallback */ }

                if (!activeBot) {
                    let user = null;
                    let session = null;
                    try {
                        const userResult = await supabase
                            .from('users')
                            .select('id, plan, monthly_messages_used, monthly_message_limit, custom_prompt')
                            .eq('id', tenantId)
                            .single();
                        if (!userResult.error) user = userResult.data;
                    } catch (_) {}
                    try {
                        const sessionResult = await supabase
                            .from('whatsapp_sessions')
                            .select('company_name, custom_prompt')
                            .eq('tenant_id', tenantId)
                            .limit(1)
                            .single();
                        if (!sessionResult.error) session = sessionResult.data;
                    } catch (_) {}

                    const prompt = session?.custom_prompt || user?.custom_prompt || null;
                    const companyName = session?.company_name || 'ALEX IO Bot';

                    activeBot = {
                        id: `telegram_${tenantId.substring(0, 8)}`,
                        tenant_id: tenantId,
                        name: companyName,
                        prompt: prompt,
                        system_prompt: prompt,
                        users: user || { id: tenantId, plan: 'enterprise', monthly_messages_used: 0, monthly_message_limit: 10000 }
                    };
                }

                botConfig = activeBot;
            }
        }

        // Si todavía no hay tenantId ni botConfig, mensaje de bienvenida genérico
        if (!tenantId && !botConfig) {
            await sendTelegramMessage(
                process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                'Hola! Para conectarte con un negocio, usá el link que te compartieron.'
            );
            return;
        }

        if (!botConfig) {
            await sendTelegramMessage(
                process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                'Lo siento, este servicio no está disponible en este momento.'
            );
            return;
        }

        if (!tenantId) tenantId = botConfig.tenant_id;

        // Si es el comando /start de vinculación y se resolvió el tenant, responder bienvenida directa
        if (isStartCommand && tenantId && botConfig) {
            const welcomeText = botConfig.welcome_message || `¡Hola! Tu chat fue vinculado con éxito a ${botConfig.name || 'nuestro negocio'}. ¿En qué te podemos ayudar hoy?`;
            await sendTelegramMessage(
                botConfig.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                welcomeText
            );
            return;
        }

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
        // 29 jul 2026: mismo bug que el de arriba -- `.catch()` encadenado
        // directo sobre el builder de `.rpc(...)` (sin `.then()`/`await`
        // antes) tira TypeError síncrono, confirmado contra el cliente
        // real. Esto corría en CADA mensaje (no solo /start), sin importar
        // el fix de botConfig -- try/catch real en vez de .catch() en el
        // builder.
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
        }, { onConflict: 'bot_id,chat_id' });

        try {
            await supabase.rpc('increment_telegram_messages', { p_bot_id: botConfig.id, p_chat_id: chatId });
        } catch (_) { /* contador best-effort, no debe bloquear la respuesta */ }

        // 4. Detectar perfil de accesibilidad (ALEX Inclusive)
        // Declaración explícita (ej. "soy sordo") corta el turno acá mismo,
        // antes de llamar a la IA.
        const { detectExplicitAccessibilityIntent, CONFIRMATION_MESSAGES } = require('../services/accessibilityIntent');
        const explicitProfileType = detectExplicitAccessibilityIntent(text);
        if (explicitProfileType) {
            const { setManualProfile } = require('../services/inclusiveProfileService');
            await setManualProfile(`tg_${userId}`, tenantId, explicitProfileType).catch(() => {});
            await sendTelegramMessage(
                botConfig.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN,
                chatId,
                CONFIRMATION_MESSAGES[explicitProfileType]
            );
            return;
        }

        const accessProfile = await analyzeAndUpdateProfile({
            userIdentifier: `tg_${userId}`,
            tenantId,
            message: text,
        }).catch(() => ({ profile_type: 'standard' }));

        // 5. Obtener historial de la conversación
        // 30 jul 2026: bug real confirmado -- `messages.role` NO EXISTE
        // (la columna real es `direction`, valores 'INBOUND'/'OUTBOUND',
        // mismo patrón ya usado en messageRouter.js). El insert de abajo
        // fallaba en cada mensaje (silenciado por el try/catch de ayer,
        // que evitó el crash pero no arregló la causa real), así que
        // NUNCA se guardaba historial -- alexBrain siempre veía una
        // conversación vacía y repetía el saludo inicial en cada turno
        // (el "loop" reportado). `alexBrain.generateResponse()` sí espera
        // `{role, content}` en el array de historial -- el mapeo pasa acá.
        const { data: history } = await supabase
            .from('messages')
            .select('direction, content')
            .eq('instance_id', botConfig.id)
            .eq('remote_jid', chatId)
            .order('created_at', { ascending: false })
            .limit(10);

        // 6. Llamar a alexBrain
        const result = await alexBrain.generateResponse({
            message: text,
            botId:   botConfig.id,
            tenantId: tenantId,
            userId:  userId,
            platform: 'telegram',
            chatId:  String(chatId),
            history: (history || []).reverse().map(m => ({
                role:    m.direction === 'OUTBOUND' ? 'assistant' : 'user',
                content: m.content
            })),
            botConfig: {
                bot_name:     botConfig.name,
                customPrompt: botConfig.prompt || botConfig.system_prompt,
                prompt:       botConfig.prompt || botConfig.system_prompt,
                welcome_message: botConfig.welcome_message,
                tenantId,
                instanceId:   botConfig.id,
                customerId:   chatId,
                platform:     'telegram',
                personality: {
                    botName:      botConfig.name,
                    systemPrompt: botConfig.prompt || botConfig.system_prompt,
                }
            }
        });

        const reply = result?.reply || result?.text || result?.response || 
                      'Lo siento, no pude procesar tu mensaje.';

        // 7. Adaptar respuesta según perfil de accesibilidad
        const adapted = adaptResponse(reply, accessProfile);
        const finalText = adapted.text || reply;

        // 8. Guardar mensaje en tabla messages
        // 29 jul 2026: .catch() directo sobre .insert(), sin .then()/await
        // antes, tiraba TypeError síncrono ANTES de mandar la respuesta
        // al usuario (paso 9, más abajo) -- ya arreglado con try/catch.
        // 30 jul 2026: pero el insert usaba `role` en vez de `direction`
        // (columna real, ver nota en el paso 5) -- fallaba SIEMPRE con un
        // error real de Postgrest, silenciado por el try/catch de ayer.
        // Nunca se guardó ni un solo mensaje de Telegram hasta este fix.
        try {
            await supabase.from('messages').insert([
                {
                    instance_id:  botConfig.id,
                    tenant_id:    tenantId,
                    remote_jid:   chatId,
                    direction:    'INBOUND',
                    content:      text,
                    platform:     'telegram',
                    message_type: 'text',
                    created_at:   new Date().toISOString()
                },
                {
                    instance_id:  botConfig.id,
                    tenant_id:    tenantId,
                    remote_jid:   chatId,
                    direction:    'OUTBOUND',
                    content:      finalText,
                    platform:     'telegram',
                    message_type: 'text',
                    created_at:   new Date().toISOString()
                }
            ]);
        } catch (_) { /* logging best-effort, no debe bloquear la respuesta */ }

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

        // 9.B Entregar la cotización PDF real si alexBrain la generó
        // (Módulo Premium, `[GENERATE_QUOTE_PDF: ...]` -- ver alexBrain.js).
        // Antes solo whatsappSaas.js (Baileys) la enviaba.
        if (result?.quotePdfBuffer) {
            try {
                await sendTelegramDocument(
                    botConfig.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN,
                    chatId,
                    result.quotePdfBuffer,
                    'Cotizacion.pdf'
                );
            } catch (docErr) {
                console.error('[Telegram] Error enviando cotización PDF:', docErr.message);
            }
        }

        // 10. Incrementar contador de mensajes del tenant (fire and forget)
        // 10 dic 2026 (A18): `.then(() => {}).catch(() => {})` no atrapa un
        // error resuelto por Postgrest (solo una excepción real) -- quedaba
        // tragado en silencio. Es el ÚNICO incremento para el canal
        // Telegram (a diferencia de index.js, que tiene un RPC atómico y
        // esto solo como fallback) -- si falla seguido, un tenant por
        // Telegram puede superar el límite de mensajes de su plan sin que
        // nadie se entere.
        supabase.from('users')
            .update({ monthly_messages_used: (user?.monthly_messages_used || 0) + 1 })
            .eq('id', tenantId)
            .then(({ error }) => {
                if (error) console.error('[Telegram] No se pudo incrementar monthly_messages_used:', error.message);
            })
            .catch((err) => console.error('[Telegram] Excepción incrementando monthly_messages_used:', err.message));

    } catch (err) {
        console.error('[Telegram] Error procesando mensaje:', err.message);
    }
});

// Helper: enviar mensaje simple
async function sendTelegramMessage(token, chatId, text) {
    if (!token) return;
    const cleanToken = String(token).replace(/['"]/g, '').trim();
    return axios.post(
        `https://api.telegram.org/bot${cleanToken}/sendMessage`,
        { chat_id: chatId, text, parse_mode: 'HTML' },
        { timeout: 10000 }
    ).catch(err => {
        console.warn('[Telegram] HTML sendMessage falló, reintentando como texto plano:', err.response?.data?.description || err.message);
        return axios.post(
            `https://api.telegram.org/bot${cleanToken}/sendMessage`,
            { chat_id: chatId, text },
            { timeout: 10000 }
        ).catch(e => console.warn('[Telegram] sendMessage plain text error:', e.response?.data?.description || e.message));
    });
}

// Helper: enviar un documento (ej. PDF de cotización) -- Telegram acepta
// subir los bytes reales vía multipart/form-data en el campo `document`.
async function sendTelegramDocument(token, chatId, buffer, filename = 'documento.pdf') {
    if (!token) return;
    const cleanToken = String(token).replace(/['"]/g, '').trim();
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('document', new Blob([buffer], { type: 'application/pdf' }), filename);
    try {
        await axios.post(`https://api.telegram.org/bot${cleanToken}/sendDocument`, form, { timeout: 15000 });
    } catch (err) {
        console.warn('[Telegram] sendDocument error:', err.response?.data?.description || err.message);
    }
}

// Helper: enviar mensaje con botones (para ALEX Inclusive quick replies)
async function sendTelegramMessageWithButtons(token, chatId, text, buttons) {
    if (!token) return;
    const cleanToken = String(token).replace(/['"]/g, '').trim();
    return axios.post(
        `https://api.telegram.org/bot${cleanToken}/sendMessage`,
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
    ).catch(err => {
        console.warn('[Telegram] HTML sendButtons falló, reintentando como texto plano:', err.response?.data?.description || err.message);
        return axios.post(
            `https://api.telegram.org/bot${cleanToken}/sendMessage`,
            {
                chat_id:      chatId,
                text,
                reply_markup: {
                    keyboard: [buttons.map(b => ({ text: b }))],
                    one_time_keyboard: true,
                    resize_keyboard:   true,
                }
            },
            { timeout: 10000 }
        ).catch(e => console.warn('[Telegram] sendButtons plain text error:', e.response?.data?.description || e.message));
    });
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

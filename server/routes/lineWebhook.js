const express = require('express');
const router  = express.Router();
const crypto  = require('crypto');
const axios   = require('axios');
const { supabase } = require('../services/supabaseClient');
const alexBrain    = require('../services/alexBrain');
const { analyzeAndUpdateProfile, adaptResponse } = require('../services/inclusiveProfileService');
const { trackAIUsage } = require('../services/aiCostTracker');
const { redis: redisClient } = require('../services/redisService');

// ── Verificación de firma HMAC-SHA256 ──────────────────────
// OBLIGATORIA según docs de LINE — sin esto cualquiera puede
// enviar requests falsos al webhook
function verifyLineSignature(body, signature, channelSecret) {
    if (!channelSecret || !signature) return false;
    const hash = crypto
        .createHmac('SHA256', channelSecret)
        .update(Buffer.isBuffer(body) ? body : Buffer.from(body))
        .digest('base64');
    return crypto.timingSafeEqual(
        Buffer.from(hash),
        Buffer.from(signature)
    );
}

// ── POST / — recibir webhooks de LINE ──────────────────────
// IMPORTANTE: necesitamos el body raw (Buffer) para verificar 
// la firma HMAC. Se debe usar express.raw en index.js antes de registrar esto.

router.post('/', async (req, res) => {
    // Responder 200 inmediatamente — LINE suspende webhooks 
    // si el servidor no responde rápido
    res.sendStatus(200);

    const signature = req.headers['x-line-signature'];
    const rawBody   = req.body; // Buffer (con express.raw)
    
    let payload;
    try {
        payload = JSON.parse(rawBody.toString());
    } catch {
        console.warn('[LINE] Could not parse webhook body');
        return;
    }

    const botId = req.query.botId;

    try {
        // PASO 4: Identificar tenant por botId o en Redis por userId
        let botConfig = null;
        let tenantId = null;

        if (botId) {
            const { data: bot } = await supabase
                .from('bots')
                .select('id, tenant_id, name, prompt, welcome_message, line_channel_access_token, line_channel_secret')
                .eq('id', botId)
                .single()
                .catch(() => ({ data: null }));
            botConfig = bot;
            if (botConfig) tenantId = botConfig.tenant_id;
        }

        // Si no hay botConfig (porque vino sin botId o no se encontró), buscar en Redis para el userId de LINE
        const firstEvent = payload.events?.[0];
        const userId = firstEvent?.source?.userId;

        if (!botConfig && userId && redisClient) {
            tenantId = await redisClient.get(`line:user:${userId}:tenant`).catch(() => null);
            if (tenantId) {
                const { data: bot } = await supabase
                    .from('bots')
                    .select('id, tenant_id, name, prompt, welcome_message, line_channel_access_token, line_channel_secret')
                    .eq('tenant_id', tenantId)
                    .eq('status', 'active')
                    .order('created_at', { ascending: true })
                    .limit(1)
                    .single()
                    .catch(() => ({ data: null }));
                botConfig = bot;
            }
        }

        if (!botConfig) {
            console.warn(`[LINE] No bot found for botId=${botId} / userId=${userId}`);
            return;
        }

        // Guardar la asociación userId -> tenant en Redis por 30 días
        if (redisClient && tenantId && userId) {
            await redisClient.set(`line:user:${userId}:tenant`, tenantId, 'EX', 60 * 60 * 24 * 30).catch(() => {});
        }

        // Verificar firma HMAC — CRÍTICO para seguridad
        const isValid = verifyLineSignature(
            rawBody, 
            signature, 
            botConfig.line_channel_secret || process.env.LINE_CHANNEL_SECRET
        );
        if (!isValid) {
            console.warn(`[LINE] Invalid signature for bot ${botId}`);
            return; // Ya respondimos 200, solo ignoramos
        }

        if (!tenantId) tenantId = botConfig.tenant_id;

        // Procesar cada evento del payload
        for (const event of (payload.events || [])) {
            // Solo procesar mensajes de texto
            if (event.type !== 'message' || event.message?.type !== 'text') {
                continue;
            }

            const userId     = event.source?.userId;
            const text       = event.message?.text;
            const replyToken = event.replyToken;

            if (!userId || !text) continue;

            // Upsert sesión de LINE
            await supabase.from('line_sessions').upsert({
                tenant_id:       tenantId,
                bot_id:          botConfig.id,
                user_id:         userId,
                last_message_at: new Date().toISOString(),
            }, { onConflict: 'bot_id,user_id' }).catch(() => {});

            // Detectar perfil de accesibilidad (ALEX Inclusive)
            // Declaración explícita (ej. "soy sordo") corta el turno acá
            // mismo, antes de llamar a la IA.
            const { detectExplicitAccessibilityIntent, CONFIRMATION_MESSAGES } = require('../services/accessibilityIntent');
            const explicitProfileType = detectExplicitAccessibilityIntent(text);
            if (explicitProfileType) {
                const { setManualProfile } = require('../services/inclusiveProfileService');
                await setManualProfile(`line_${userId}`, tenantId, explicitProfileType).catch(() => {});
                await axios.post(
                    'https://api.line.me/v2/bot/message/reply',
                    { replyToken, messages: [{ type: 'text', text: CONFIRMATION_MESSAGES[explicitProfileType] }] },
                    {
                        headers: {
                            'Content-Type':  'application/json',
                            'Authorization': `Bearer ${botConfig.line_channel_access_token || process.env.LINE_CHANNEL_ACCESS_TOKEN}`
                        },
                        timeout: 10000
                    }
                ).catch(() => {});
                continue;
            }

            let accessProfile = { profile_type: 'standard' };
            if (analyzeAndUpdateProfile) {
                accessProfile = await analyzeAndUpdateProfile({
                    userIdentifier: `line_${userId}`,
                    tenantId,
                    message: text,
                }).catch(() => ({ profile_type: 'standard' }));
            }

            // Obtener historial
            const { data: history } = await supabase
                .from('messages')
                .select('role, content')
                .eq('instance_id', botConfig.id)
                .eq('remote_jid', userId)
                .eq('platform', 'line')
                .order('created_at', { ascending: false })
                .limit(10);

            // Llamar a alexBrain
            const result = await alexBrain.generateResponse({
                message: text,
                botId:   botConfig.id,
                tenantId: tenantId,
                userId:  userId,
                platform: 'line',
                history: (history || []).reverse().map(m => ({
                    role: m.role, content: m.content
                })),
                botConfig: {
                    bot_name:     botConfig.name,
                    customPrompt: botConfig.prompt || botConfig.system_prompt,
                    prompt:       botConfig.prompt || botConfig.system_prompt,
                    welcome_message: botConfig.welcome_message,
                    tenantId,
                    instanceId:   botConfig.id,
                    customerId:   userId,
                    platform:     'line',
                    personality: {
                        botName:      botConfig.name,
                        systemPrompt: botConfig.prompt || botConfig.system_prompt,
                    }
                }
            });

            const reply = result?.reply || result?.text || 
                          result?.response || 'Lo siento, no pude procesar tu mensaje.';

            // --- TAREA 7: Track AI Cost ---
            trackAIUsage({
                tenantId,
                instanceId: botConfig.id,
                provider: 'openai',
                model: 'gpt-4o-mini',
                tokensIn: Math.ceil(((botConfig.prompt || '') + text).length / 4),
                tokensOut: Math.ceil(reply.length / 4)
            }).catch(() => {});

            // Adaptar según perfil de accesibilidad
            let adapted = { text: reply };
            if (adaptResponse) {
                adapted = adaptResponse(reply, accessProfile) || { text: reply };
            }
            
            // --- TAREA 5: LINE Inclusive UI ---
            if (accessProfile?.profile_type === 'senior_dual') {
                adapted.text = '🔵 ' + adapted.text;
            }
            const finalText  = adapted.text || reply;

            // Guardar en messages
            await supabase.from('messages').insert([
                { instance_id: botConfig.id, tenant_id: tenantId,
                  remote_jid: userId, role: 'user', content: text,
                  platform: 'line', created_at: new Date().toISOString() },
                { instance_id: botConfig.id, tenant_id: tenantId,
                  remote_jid: userId, role: 'assistant', content: finalText,
                  platform: 'line', created_at: new Date().toISOString() }
            ]).catch(() => {});

            // Responder usando replyToken (GRATIS, expira en 30s)
            // Si hay quick replies de accesibilidad → quick reply de LINE
            const messages = [{
                type: 'text',
                text: finalText,
                ...(adapted.quickReplies?.length > 0 ? {
                    quickReply: {
                        items: adapted.quickReplies.slice(0, 13).map(qr => ({
                            type:   'action',
                            action: { type: 'message', label: qr.slice(0, 20), text: qr }
                        }))
                    }
                } : {})
            }];

            await axios.post(
                'https://api.line.me/v2/bot/message/reply',
                { replyToken, messages },
                {
                    headers: {
                        'Content-Type':  'application/json',
                        'Authorization': `Bearer ${botConfig.line_channel_access_token || process.env.LINE_CHANNEL_ACCESS_TOKEN}`
                    },
                    timeout: 10000
                }
            ).catch(err => 
                console.warn('[LINE] reply error:', err.response?.data || err.message)
            );
        }
    } catch (err) {
        console.error('[LINE] Error procesando webhook:', err.message);
    }
});

// POST /api/line/set-webhook
// Llamado desde el frontend cuando el cliente guarda sus credenciales
const { authenticateTenant } = require('../middleware/auth'); // assuming standard auth middleware

router.post('/set-webhook', authenticateTenant, async (req, res) => {
    const { botId, channelAccessToken, channelSecret, channelId } = req.body;
    const tenantId = req.tenant.id;

    if (!botId || !channelAccessToken || !channelSecret) {
        return res.status(400).json({ 
            error: 'botId, channelAccessToken y channelSecret son requeridos' 
        });
    }

    try {
        // Verificar que el token es válido llamando a LINE
        const profileRes = await axios.get(
            'https://api.line.me/v2/bot/info',
            { 
                headers: { 'Authorization': `Bearer ${channelAccessToken}` },
                timeout: 8000 
            }
        );

        if (!profileRes.data?.userId) {
            throw new Error('Channel Access Token inválido');
        }

        const botInfo = profileRes.data;

        // La URL del webhook incluye botId para identificar el bot
        const webhookUrl = `${process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/api/line/webhook?botId=${botId}`;

        // LINE no tiene un endpoint para registrar el webhook programáticamente
        // El cliente debe configurarlo manualmente en LINE Developers Console
        // Pero podemos verificar y guardar las credenciales

        await supabase.from('bots').update({
            line_channel_access_token: channelAccessToken,
            line_channel_secret:       channelSecret,
            line_channel_id:           channelId || botInfo.userId,
            line_webhook_registered:   true,
            provider:                  'line',
            updated_at:                new Date().toISOString()
        }).eq('id', botId).eq('tenant_id', tenantId);

        console.log(`✅ [LINE] Credenciales guardadas para bot ${botInfo.displayName}`);

        res.json({
            success:      true,
            bot_name:     botInfo.displayName,
            bot_followers: botInfo.followers || 0,
            webhook_url:  webhookUrl,
            // Indicar al frontend que el cliente debe configurar manualmente
            manual_step_required: true,
            manual_step_url: 'https://developers.line.biz/console/',
            manual_step_instructions: [
                '1. Ir a LINE Developers Console',
                '2. Seleccionar tu canal de Messaging API',
                `3. En la pestaña "Messaging API", pegar esta URL en "Webhook URL": ${webhookUrl}`,
                '4. Hacer clic en "Verify" para confirmar',
                '5. Activar "Use webhook"',
                '6. IMPORTANTE: Desactivar "Auto-reply messages" para evitar respuestas duplicadas'
            ]
        });
    } catch (err) {
        const msg = err.response?.data?.message || err.message;
        console.error('[LINE] set-webhook error:', msg);
        res.status(500).json({ error: msg });
    }
});

module.exports = router;

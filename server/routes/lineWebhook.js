/**
 * lineWebhook.js — LINE Messaging API webhook (reescrito de cero, 23 julio 2026).
 *
 * El original (lineWebhook.legacy.js, desmontado y borrado 30 jul 2026
 * tras una semana estable en producción) estaba muerto de punta a punta
 * pese a figurar como "webhook verificado" en LINE Console:
 *   1. Asumía req.body como Buffer vía un express.raw() montado DESPUÉS del
 *      express.json() global de index.js — body-parser saltea el raw si el
 *      body ya fue parseado, así que JSON.parse("[object Object]") mataba
 *      TODO mensaje real en la primera línea. (El botón "Verify" de LINE daba
 *      verde igual porque el handler respondía 200 ANTES de parsear.)
 *   2. Encadenaba .catch() directo sobre query builders de supabase-js
 *      (.single().catch(), .upsert().catch()) — TypeError inmediato,
 *      confirmado empíricamente contra la versión instalada.
 *   3. Seleccionaba bots.welcome_message y actualizaba bots.provider —
 *      columnas que NO existen en la base real (confirmado por consulta
 *      directa): el lookup fallaba y /set-webhook reportaba éxito sin
 *      guardar nada.
 *   4. Leía/escribía messages con una columna `role` que no existe — el
 *      historial siempre vacío y el logging fallando en silencio.
 *
 * Este archivo usa req.rawBody (capturado por el verify callback del
 * express.json() global — mismo mecanismo que Meta/TikTok/Binance/Discord),
 * maybeSingle() sin .catch() sobre builders, solo columnas reales, y el
 * esquema real de messages (direction/message_type). Tests:
 * tests/line.webhook.test.js (corren en npm test, sin red ni env).
 */

const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const { supabase } = require('../services/supabaseClient');
const alexBrain = require('../services/alexBrain');
const { analyzeAndUpdateProfile, adaptResponse, setManualProfile } = require('../services/inclusiveProfileService');
const { detectExplicitAccessibilityIntent, CONFIRMATION_MESSAGES } = require('../services/accessibilityIntent');
const { trackAIUsage } = require('../services/aiCostTracker');
const { MODELS } = require('../config/aiModels');
const { redis: redisClient } = require('../services/redisService');
const { logInfo, logError } = require('../utils/logger');

const LINE_REPLY_URL = 'https://api.line.me/v2/bot/message/reply';
const BOT_COLUMNS = 'id, tenant_id, name, prompt, line_channel_access_token, line_channel_secret';

// ── Firma HMAC-SHA256 sobre los bytes crudos (base64), timing-safe ────────
function verifyLineSignature(rawBody, signature, channelSecret) {
    if (!channelSecret || !signature || !rawBody) return false;
    const expected = crypto
        .createHmac('SHA256', channelSecret)
        .update(rawBody)
        .digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(String(signature));
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

// ── Historial: messages usa direction (INBOUND/OUTBOUND), no `role` ───────
function mapHistoryRows(rows) {
    return (rows || [])
        .slice()
        .reverse()
        .map(m => ({
            role: m.direction === 'INBOUND' ? 'user' : 'assistant',
            content: m.content
        }));
}

// ── Resolución del bot: botId explícito, o Redis (userId→tenant) ──────────
async function resolveBotConfig(botId, lineUserId) {
    if (botId) {
        const { data, error } = await supabase
            .from('bots')
            .select(BOT_COLUMNS)
            .eq('id', botId)
            .maybeSingle();
        if (error) logError('[LINE] Error buscando bot por id:', error.message);
        if (data) return data;
    }

    if (lineUserId && redisClient) {
        const tenantId = await redisClient.get(`line:user:${lineUserId}:tenant`).catch(() => null);
        if (tenantId) {
            const { data, error } = await supabase
                .from('bots')
                .select(BOT_COLUMNS)
                .eq('tenant_id', tenantId)
                .eq('status', 'active')
                .order('created_at', { ascending: true })
                .limit(1)
                .maybeSingle();
            if (error) logError('[LINE] Error buscando bot por tenant:', error.message);
            if (data) return data;
        }
    }
    return null;
}

async function replyToLine(replyToken, messages, accessToken) {
    return axios.post(LINE_REPLY_URL, { replyToken, messages }, {
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${accessToken}`
        },
        timeout: 10000
    });
}

// ── POST / — webhook de LINE ──────────────────────────────────────────────
router.post('/', async (req, res) => {
    // LINE suspende webhooks lentos — ack inmediato, procesamiento después.
    res.sendStatus(200);

    // Bytes crudos reales, capturados por el express.json({verify}) global.
    const rawBody = req.rawBody
        || (Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {})));

    let payload;
    try {
        payload = JSON.parse(rawBody.toString('utf8'));
    } catch (e) {
        logError('[LINE] Body no parseable, se ignora');
        return;
    }

    const events = Array.isArray(payload.events) ? payload.events : [];
    if (events.length === 0) return; // El "Verify" de LINE manda events vacíos.

    const botId = req.query.botId;
    const signature = req.headers['x-line-signature'];

    try {
        const firstUserId = events[0]?.source?.userId;
        const botConfig = await resolveBotConfig(botId, firstUserId);

        if (!botConfig) {
            logError(`[LINE] Bot no encontrado (botId=${botId || 'n/a'} userId=${firstUserId || 'n/a'})`);
            return;
        }

        const tenantId = botConfig.tenant_id;
        const channelSecret = botConfig.line_channel_secret || process.env.LINE_CHANNEL_SECRET;
        const accessToken = botConfig.line_channel_access_token || process.env.LINE_CHANNEL_ACCESS_TOKEN;

        // Fail-closed: sin secreto no se procesa nada; firma inválida tampoco.
        if (!verifyLineSignature(rawBody, signature, channelSecret)) {
            logError(`[LINE] Firma inválida o secreto ausente para bot ${botConfig.id} — descartado`);
            return;
        }

        // Asociación userId→tenant para resolver mensajes futuros sin botId.
        if (redisClient && tenantId && firstUserId) {
            await redisClient.set(`line:user:${firstUserId}:tenant`, tenantId, 'EX', 60 * 60 * 24 * 30).catch(() => {});
        }

        for (const event of events) {
            if (event.type !== 'message' || event.message?.type !== 'text') continue;

            const userId = event.source?.userId;
            const text = event.message?.text;
            const replyToken = event.replyToken;
            if (!userId || !text || !replyToken) continue;

            // Sesión de LINE (best-effort, sin .catch sobre el builder).
            const { error: sessErr } = await supabase.from('line_sessions').upsert({
                tenant_id: tenantId,
                bot_id: botConfig.id,
                user_id: userId,
                last_message_at: new Date().toISOString()
            }, { onConflict: 'bot_id,user_id' });
            if (sessErr) logError('[LINE] line_sessions upsert:', sessErr.message);

            // ALEX Inclusive: declaración explícita corta el turno acá.
            const explicitProfileType = detectExplicitAccessibilityIntent(text);
            if (explicitProfileType) {
                await setManualProfile(`line_${userId}`, tenantId, explicitProfileType).catch(() => {});
                await replyToLine(replyToken, [
                    { type: 'text', text: CONFIRMATION_MESSAGES[explicitProfileType] }
                ], accessToken).catch(err => logError('[LINE] reply error:', err.response?.data?.message || err.message));
                continue;
            }

            let accessProfile = { profile_type: 'standard' };
            if (analyzeAndUpdateProfile) {
                accessProfile = await analyzeAndUpdateProfile({
                    userIdentifier: `line_${userId}`,
                    tenantId,
                    message: text
                }).catch(() => ({ profile_type: 'standard' }));
            }

            // Historial real (direction/content — el esquema que existe).
            const { data: historyRows, error: histErr } = await supabase
                .from('messages')
                .select('direction, content')
                .eq('instance_id', botConfig.id)
                .eq('remote_jid', userId)
                .eq('platform', 'line')
                .order('created_at', { ascending: false })
                .limit(10);
            if (histErr) logError('[LINE] Error cargando historial:', histErr.message);

            const result = await alexBrain.generateResponse({
                message: text,
                history: mapHistoryRows(historyRows),
                botConfig: {
                    bot_name: botConfig.name,
                    customPrompt: botConfig.prompt,
                    prompt: botConfig.prompt,
                    tenantId,
                    instanceId: botConfig.id,
                    customerId: userId,
                    platform: 'line',
                    personality: {
                        botName: botConfig.name,
                        systemPrompt: botConfig.prompt
                    }
                }
            });

            const reply = result?.text || result?.reply || result?.response
                || 'Lo siento, no pude procesar tu mensaje.';

            // trackAIUsage es fire-and-forget y devuelve undefined (no una
            // Promise) — encadenarle .catch() crashea. Confirmado en vivo.
            try {
                trackAIUsage({
                    tenantId,
                    instanceId: botConfig.id,
                    provider: 'openai',
                    model: MODELS.OPENAI_CHAT,
                    tokensIn: Math.ceil(((botConfig.prompt || '') + text).length / 4),
                    tokensOut: Math.ceil(reply.length / 4)
                });
            } catch (e) { /* telemetría, no crítica */ }

            // Adaptación por perfil de accesibilidad (paridad con WhatsApp/Telegram).
            let adapted = { text: reply };
            if (adaptResponse) {
                adapted = adaptResponse(reply, accessProfile) || { text: reply };
            }
            if (accessProfile?.profile_type === 'senior_dual') {
                adapted.text = '🔵 ' + adapted.text;
            }
            const finalText = adapted.text || reply;

            // Logging con el esquema REAL de messages.
            const { error: logErr } = await supabase.from('messages').insert([
                {
                    instance_id: botConfig.id, tenant_id: tenantId, remote_jid: userId,
                    direction: 'INBOUND', message_type: 'text', content: text, platform: 'line'
                },
                {
                    instance_id: botConfig.id, tenant_id: tenantId, remote_jid: userId,
                    direction: 'OUTBOUND', message_type: 'text', content: finalText, platform: 'line'
                }
            ]);
            if (logErr) logError('[LINE] Error logueando mensajes:', logErr.message);

            const messages = [{
                type: 'text',
                text: finalText,
                ...(adapted.quickReplies?.length > 0 ? {
                    quickReply: {
                        items: adapted.quickReplies.slice(0, 13).map(qr => ({
                            type: 'action',
                            action: { type: 'message', label: qr.slice(0, 20), text: qr }
                        }))
                    }
                } : {})
            }];

            await replyToLine(replyToken, messages, accessToken)
                .catch(err => logError('[LINE] reply error:', err.response?.data?.message || err.message));

            logInfo(`[LINE] Respondido a ${userId} (bot ${botConfig.id})`);
        }
    } catch (err) {
        logError('[LINE] Error procesando webhook:', err.message);
    }
});

// ── POST /set-webhook — guardar credenciales del canal por bot ────────────
const { authenticateTenant } = require('../middleware/auth');

router.post('/set-webhook', authenticateTenant, async (req, res) => {
    const { botId, channelAccessToken, channelSecret, channelId } = req.body;
    const tenantId = req.tenant.id;

    if (!botId || !channelAccessToken || !channelSecret) {
        return res.status(400).json({
            error: 'botId, channelAccessToken y channelSecret son requeridos'
        });
    }

    try {
        // Validar el token contra la API real de LINE antes de guardar nada.
        const profileRes = await axios.get('https://api.line.me/v2/bot/info', {
            headers: { 'Authorization': `Bearer ${channelAccessToken}` },
            timeout: 8000
        });

        if (!profileRes.data?.userId) {
            throw new Error('Channel Access Token inválido');
        }
        const botInfo = profileRes.data;

        const webhookUrl = `${process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/api/line/webhook?botId=${botId}`;

        // Solo columnas que EXISTEN en bots (el original incluía `provider`,
        // que no existe — el UPDATE entero fallaba y se reportaba éxito falso).
        const { data: updated, error: updErr } = await supabase.from('bots').update({
            line_channel_access_token: channelAccessToken,
            line_channel_secret: channelSecret,
            line_channel_id: channelId || botInfo.userId,
            line_webhook_registered: true,
            updated_at: new Date().toISOString()
        }).eq('id', botId).eq('tenant_id', tenantId).select('id');

        if (updErr) {
            logError('[LINE] Error guardando credenciales:', updErr.message);
            return res.status(500).json({ error: 'No se pudieron guardar las credenciales' });
        }
        if (!updated || updated.length === 0) {
            // El bot no existe o no pertenece a este tenant — 404 genérico.
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        logInfo(`✅ [LINE] Credenciales guardadas para bot ${botInfo.displayName}`);

        res.json({
            success: true,
            bot_name: botInfo.displayName,
            bot_followers: botInfo.followers || 0,
            webhook_url: webhookUrl,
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
        logError('[LINE] set-webhook error:', msg);
        res.status(500).json({ error: msg });
    }
});

module.exports = router;
module.exports._internal = { verifyLineSignature, mapHistoryRows, resolveBotConfig };

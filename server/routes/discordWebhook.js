/**
 * server/routes/discordWebhook.js
 *
 * Discord Interactions Webhook Handler.
 * Handles:
 * - PING verification (type 1) — required by Discord
 * - Slash command interactions (type 2) — routed to ALEX IO brain
 * - Message component interactions (type 3) — routed to ALEX IO brain
 *
 * Uses Ed25519 signature verification via discord-interactions.
 */

const express = require('express');
const router = express.Router();
const { verifyKey } = require('discord-interactions');
const { supabase, isSupabaseEnabled } = require('../services/supabaseClient');
const { loadInstanceConfig } = require('../services/instanceLoader');

// 23 julio 2026 (bug preexistente real encontrado y arreglado): index.js
// monta un express.json() GLOBAL (sin filtro de path) ANTES que este router,
// que consume el body y deja `req.body` como objeto ya parseado -- el
// `express.raw({type:'application/json'})` de acá abajo llega tarde y nunca
// hace nada (confirmado con una prueba aislada de Express: mismo patrón,
// mismo resultado). Eso significa que `verifyKey(req.body, ...)` NUNCA
// pudo haber verificado una firma real (recibía un objeto, no el buffer
// crudo que Ed25519 necesita), y `JSON.parse(req.body.toString())` fallaba
// siempre con "Invalid JSON" apenas Discord mandara un request real -- otra
// confirmación de que este conector nunca se probó de punta a punta. Se
// usa `req.rawBody` (ya capturado globalmente por el `verify` callback del
// express.json() de index.js, mismo mecanismo que ya usan Meta/TikTok/
// Binance) en vez de `req.body` para ambas cosas.
router.post('/', async (req, res) => {
    const signature = req.headers['x-signature-ed25519'];
    const timestamp = req.headers['x-signature-timestamp'];
    const publicKey = process.env.DISCORD_PUBLIC_KEY;
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));

    // 31 jul 2026 (auditoría STRIDE): antes, sin DISCORD_PUBLIC_KEY
    // configurada, la verificación se saltaba por completo (mismo patrón
    // fail-open ya corregido para Telegram/360dialog/MercadoPago/Email).
    // Fail-closed real: sin key configurada, se rechaza en producción.
    if (!publicKey) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[Discord] DISCORD_PUBLIC_KEY no configurada -- rechazando webhook en producción.');
            return res.status(401).send('Signature verification not configured');
        }
        console.warn('[Discord] DISCORD_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).');
    } else {
        if (!signature || !timestamp) {
            console.warn('[Discord] Firma ausente — rechazando request');
            return res.status(401).send('Bad request signature');
        }

        const isValid = verifyKey(rawBody, signature, timestamp, publicKey);
        if (!isValid) {
            console.warn('[Discord] Firma inválida — rechazando');
            return res.status(401).send('Bad request signature');
        }
    }

    let body;
    try {
        body = JSON.parse(rawBody.toString());
    } catch (e) {
        console.error('[Discord] Error parseando body:', e.message);
        return res.status(400).send('Invalid JSON');
    }

    // PING — Discord verifica el endpoint al configurarlo
    if (body.type === 1) {
        console.log('[Discord] PING recibido — respondiendo PONG');
        return res.json({ type: 1 });
    }

    // APPLICATION_COMMAND (2) or MESSAGE_COMPONENT (3)
    if (body.type === 2 || body.type === 3) {
        const text = body.data?.options?.[0]?.value
            || body.data?.name
            || 'hola';
        const userId = body.member?.user?.id || body.user?.id;
        const botId = req.query.botId;

        try {
            // 23 julio 2026 (bug real encontrado y arreglado): antes se llamaba
            // a alexBrain.generateResponse({botId, message, userId, platform})
            // -- esa función no reconoce esas claves (su firma real es
            // {message, history, botConfig, isAudio}), así que botConfig
            // siempre quedaba vacío y CUALQUIER respuesta de Discord usaba el
            // guion genérico de ventas de ALEX IO, sin importar el prompt real
            // del tenant, y compartía un bucket 'default'/'unknown' de cache/
            // cuota entre todos los tenants. Se resuelve igual que
            // Telegram/WebChat/etc.: cargar la config real vía
            // loadInstanceConfig (mismo helper compartido, ya usado en
            // messageRouter.js/telegramWebhook.js/webhooks-multi.js) y armar
            // el botConfig correctamente antes de llamar a generateResponse.
            const instanceConfig = await loadInstanceConfig(botId) || {};
            const tenantId = instanceConfig.tenantId || 'tenant_superadmin';

            const botConfig = {
                bot_name: instanceConfig.personality?.botName || instanceConfig.companyName || 'Asistente',
                customPrompt: instanceConfig.personality?.systemPrompt || instanceConfig.customPrompt || '',
                personality: instanceConfig.personality || { botName: 'Asistente' },
                tenantId,
                instanceId: botId,
                customerId: userId
            };

            let history = [];
            if (isSupabaseEnabled && botId && userId) {
                const { data: pastMessages } = await supabase
                    .from('messages')
                    .select('direction, content')
                    .eq('instance_id', botId)
                    .eq('remote_jid', userId)
                    .order('created_at', { ascending: false })
                    .limit(10);
                history = (pastMessages || []).reverse().map(m => ({
                    role: m.direction === 'INBOUND' ? 'user' : 'assistant',
                    content: m.content
                }));
            }

            const result = await require('../services/alexBrain').generateResponse({
                message: text,
                history,
                botConfig
            });
            const reply = result?.text || 'No tengo una respuesta en este momento.';

            // Log inbound/outbound para que la próxima interacción de este
            // mismo usuario tenga historial real (mismo patrón que el resto
            // de los canales) -- fire-and-forget, no bloquea la respuesta.
            if (isSupabaseEnabled && botId && userId) {
                supabase.from('messages').insert([
                    { instance_id: botId, tenant_id: tenantId, remote_jid: userId, direction: 'INBOUND', message_type: 'text', content: text },
                    { instance_id: botId, tenant_id: tenantId, remote_jid: userId, direction: 'OUTBOUND', message_type: 'text', content: reply }
                ]).then(({ error }) => {
                    if (error) console.warn('[Discord] Error logueando mensajes:', error.message);
                });
            }

            return res.json({
                type: 4, // CHANNEL_MESSAGE_WITH_SOURCE
                data: { content: reply }
            });
        } catch (e) {
            console.error('[Discord] Error generando respuesta:', e.message);
            return res.json({
                type: 4,
                data: { content: 'Lo siento, ocurrió un error procesando tu mensaje.' }
            });
        }
    }

    // Fallback for unknown interaction types
    res.json({ type: 1 });
});

module.exports = router;

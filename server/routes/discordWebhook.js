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
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('../services/supabaseClient');
const { loadInstanceConfig } = require('../services/instanceLoader');
const { decrypt } = require('../utils/encryptionHelper');

const db = () => supabaseAdmin || supabase;

// 20 agosto 2026 -- Discord tiene 2 formas de conectar (DiscordConnect.jsx):
// (1) bot compartido de ALEX IO + `guildId` del tenant (invitar el bot
// oficial a su servidor), o (2) bot propio del tenant (Bot Token + Public
// Key + Application ID, mismo patrón que TikTok). Hallazgo real: el (1) ya
// guardaba `guildId` vía /channel-credentials desde que se construyó, pero
// este webhook NUNCA lo leía para resolver el tenant -- solo confiaba en
// `req.query.botId` (que la UI real nunca setea). Se resuelve el tenant
// real por `application_id`/`guild_id` del propio payload de Discord (los
// trae cualquier interacción real) contra `whatsapp_sessions`
// (provider='discord'). Si el tenant tiene su propia Public Key guardada
// (opción de bot propio), se verifica la firma con ESA clave -- si no, cae
// a la `DISCORD_PUBLIC_KEY` global (bot compartido, o demo/test ya
// verificado en producción). `req.query.botId` se mantiene como último
// fallback para no romper nada de lo ya probado.
async function resolveTenantDiscordSession(applicationId, guildId) {
    if (!isSupabaseEnabled || (!applicationId && !guildId)) return null;
    const baseSelect = () => db()
        .from('whatsapp_sessions')
        .select('instance_id, tenant_id, credentials_encrypted, status')
        .eq('provider', 'discord')
        .eq('status', 'online');

    try {
        // application_id (bot propio) es más específico que guild_id (bot
        // compartido) -- se prueba primero.
        if (applicationId) {
            const { data } = await baseSelect().eq('external_mapping_key', applicationId).maybeSingle();
            if (data) return data;
        }
        if (guildId) {
            const { data } = await baseSelect().eq('external_mapping_key', guildId).maybeSingle();
            if (data) return data;
        }
        return null;
    } catch (err) {
        console.warn('[Discord] No se pudo resolver el tenant por application_id/guild_id, usando fallback:', err.message);
        return null;
    }
}

function extractTenantPublicKey(session) {
    if (!session?.credentials_encrypted) return null;
    try {
        const decrypted = JSON.parse(decrypt(session.credentials_encrypted));
        return decrypted.publicKey || null;
    } catch {
        return null;
    }
}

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
    const globalPublicKey = process.env.DISCORD_PUBLIC_KEY;
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));

    // Parseo temprano SOLO para extraer application_id/guild_id -- no se
    // actúa sobre nada del contenido todavía, es únicamente la clave de
    // búsqueda para saber CON QUÉ Public Key verificar la firma real.
    let earlyBody = {};
    try { earlyBody = JSON.parse(rawBody.toString()); } catch { /* se valida abajo */ }

    const tenantSession = await resolveTenantDiscordSession(earlyBody.application_id, earlyBody.guild_id);
    const tenantPublicKey = extractTenantPublicKey(tenantSession);
    const publicKey = tenantPublicKey || globalPublicKey;

    // 31 jul 2026 (auditoría STRIDE): antes, sin DISCORD_PUBLIC_KEY
    // configurada, la verificación se saltaba por completo (mismo patrón
    // fail-open ya corregido para Telegram/360dialog/MercadoPago/Email).
    // Fail-closed real: sin key configurada, se rechaza en producción.
    if (!publicKey) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[Discord] Ni la key del tenant ni DISCORD_PUBLIC_KEY están configuradas -- rechazando webhook en producción.');
            return res.status(401).send('Signature verification not configured');
        }
        console.warn('[Discord] Sin ninguna Public Key configurada -- verificación salteada (solo fuera de producción).');
    } else {
        if (!signature || !timestamp) {
            console.warn('[Discord] Firma ausente — rechazando request');
            return res.status(401).send('Bad request signature');
        }

        // 20 agosto 2026 (bug real encontrado en la propia verificación de esta
        // sesión): verifyKey() de discord-interactions es ASYNC -- sin este
        // `await`, `isValid` era siempre el objeto Promise (truthy), así que
        // `if (!isValid)` nunca rechazaba nada, sin importar qué firma llegara.
        // Confirmado con una prueba real: una firma calculada con una clave
        // DISTINTA a la publicada igual pasaba. Nunca se había verificado de
        // verdad ninguna firma desde que se reescribió este archivo.
        const isValid = await verifyKey(rawBody, signature, timestamp, publicKey);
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
        // Tenant real resuelto arriba por application_id/guild_id --
        // `req.query.botId` queda solo como último fallback (bot global/
        // demo, mismo comportamiento ya verificado en producción).
        const botId = tenantSession?.instance_id || req.query.botId;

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
            const tenantId = tenantSession?.tenant_id || instanceConfig.tenantId || 'tenant_superadmin';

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

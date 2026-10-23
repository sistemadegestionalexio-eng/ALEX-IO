// server/routes/admin/connectorDiagnostics.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- diagnósticos en vivo de Telegram/Discord/Telnyx/
// Zernio/Meta, registro de webhooks, y sync de prueba contra CRM externo.
// Montado dentro de adminRoutes.js, que ya aplica authenticateTenant +
// requireRole('SUPERADMIN') + el chequeo de Supabase antes de delegar
// acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, supabaseAdmin } = require('../../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ==========================================
// DIAGNÓSTICO DE TELEGRAM (bot compartido, solo SUPERADMIN)
// ==========================================
// 23 julio 2026: confirmar en vivo si TELEGRAM_BOT_TOKEN está cargado en
// Render y si el webhook del bot compartido (@Alexio_saas_bot) sigue
// registrado -- sin exponer el token nunca. Usa getMe (valida el token +
// devuelve el username real) y getWebhookInfo (URL registrada, updates
// pendientes, último error si Telegram no pudo entregar un mensaje).
router.get('/test-telegram', async (req, res) => {
    const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!token) {
        return res.json({ success: true, result: { ok: false, error: 'TELEGRAM_BOT_TOKEN no configurada' } });
    }

    try {
        const meRes = await axios.get(`https://api.telegram.org/bot${token}/getMe`, { timeout: 8000 });
        if (!meRes.data?.ok) {
            return res.json({ success: true, result: { ok: false, error: 'Token inválido según Telegram (getMe falló)' } });
        }
        const botUsername = meRes.data.result?.username;

        const whRes = await axios.get(`https://api.telegram.org/bot${token}/getWebhookInfo`, { timeout: 8000 });
        const wh = whRes.data?.result || {};

        return res.json({
            success: true,
            result: {
                ok: true,
                botUsername,
                webhookUrl: wh.url || null,
                webhookRegistered: !!wh.url,
                pendingUpdateCount: wh.pending_update_count ?? 0,
                lastErrorMessage: wh.last_error_message || null,
                lastErrorDate: wh.last_error_date ? new Date(wh.last_error_date * 1000).toISOString() : null
            }
        });
    } catch (err) {
        console.error('[test-telegram] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: { ok: false, error: err?.response?.data?.description || err.message }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE DISCORD (solo SUPERADMIN)
// ==========================================
// 23 julio 2026: mismo patrón que test-telegram -- confirmar en vivo si
// DISCORD_BOT_TOKEN/DISCORD_PUBLIC_KEY están cargados en Render, sin
// exponerlos. A diferencia de Telegram, Discord no tiene un "webhook URL"
// registrado vía API -- la URL de interacciones se configura a mano en el
// Developer Portal, así que no hay nada que consultar del lado de esa
// parte; solo se puede confirmar que el bot token es válido (GET
// /users/@me) y que la public key para verificar firmas está presente.
router.get('/test-discord', async (req, res) => {
    const botToken = (process.env.DISCORD_BOT_TOKEN || '').trim();
    const publicKey = (process.env.DISCORD_PUBLIC_KEY || '').trim();

    if (!botToken) {
        return res.json({
            success: true,
            result: { ok: false, error: 'DISCORD_BOT_TOKEN no configurada', publicKeyConfigured: !!publicKey }
        });
    }

    try {
        const meRes = await axios.get('https://discord.com/api/v10/users/@me', {
            headers: { Authorization: `Bot ${botToken}` },
            timeout: 8000
        });
        return res.json({
            success: true,
            result: {
                ok: true,
                botUsername: `${meRes.data.username}${meRes.data.discriminator && meRes.data.discriminator !== '0' ? '#' + meRes.data.discriminator : ''}`,
                botId: meRes.data.id,
                publicKeyConfigured: !!publicKey
            }
        });
    } catch (err) {
        console.error('[test-discord] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: {
                ok: false,
                error: err?.response?.data?.message || err.message,
                publicKeyConfigured: !!publicKey
            }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE TELNYX (solo SUPERADMIN)
// ==========================================
// 31 julio 2026: mismo patrón que test-telegram/test-discord -- confirmar
// en vivo si TELNYX_API_KEY/TELNYX_PHONE_NUMBER/TELNYX_PUBLIC_KEY están
// cargados en Render y son válidos, sin exponerlos. Se reusa el mismo
// endpoint de solo-lectura que ya usa telnyxAdapter.js's healthCheck()
// (GET /v2/phone_numbers) -- ya confirmado como forma real de validar la
// key sin efectos secundarios.
router.get('/test-telnyx', async (req, res) => {
    const apiKey = (process.env.TELNYX_API_KEY || '').trim();
    const configuredPhone = (process.env.TELNYX_PHONE_NUMBER || '').trim();
    const publicKeyConfigured = !!(process.env.TELNYX_PUBLIC_KEY || '').trim();

    if (!apiKey) {
        return res.json({
            success: true,
            result: { ok: false, error: 'TELNYX_API_KEY no configurada', publicKeyConfigured }
        });
    }

    try {
        const phonesRes = await axios.get('https://api.telnyx.com/v2/phone_numbers', {
            headers: { Authorization: `Bearer ${apiKey}` },
            timeout: 8000
        });
        const numbers = (phonesRes.data?.data || []).map(p => p.phone_number);
        return res.json({
            success: true,
            result: {
                ok: true,
                numbersOnAccount: numbers,
                configuredPhoneNumber: configuredPhone || null,
                configuredPhoneMatchesAccount: configuredPhone ? numbers.includes(configuredPhone) : null,
                publicKeyConfigured
            }
        });
    } catch (err) {
        console.error('[test-telnyx] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: {
                ok: false,
                error: err?.response?.data?.errors?.[0]?.detail || err.message,
                publicKeyConfigured
            }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE YCLOUD (solo SUPERADMIN)
// ==========================================
// 22 octubre 2026: mismo patrón que test-telnyx/test-discord/test-telegram
// -- sin esto, no hay forma de saber desde afuera si YCLOUD_API_KEY está
// cargada/es válida en Render, sin exponerla nunca. Endpoint confirmado
// contra docs.ycloud.com (no inventado): GET /whatsapp/businessAccounts
// ("List WABAs"), header `X-API-Key`, respuesta paginada
// `{items: [{id, name, accountReviewStatus, ...}]}`.
router.get('/test-sandalphon', async (req, res) => {
    const sandalphonService = require('../../services/sandalphonService');
    try {
        const health = await sandalphonService.checkHealth();
        res.json({
            success: true,
            result: {
                ok: true,
                healthStatus: health?.status || health,
                apiKeyConfigured: sandalphonService.isConfigured()
            }
        });
    } catch (err) {
        console.error('[test-sandalphon] falló:', err?.response?.status, err?.response?.data || err.message);
        res.json({
            success: true,
            result: {
                ok: false,
                error: err?.response?.data?.error || err.message,
                apiKeyConfigured: sandalphonService.isConfigured()
            }
        });
    }
});

router.get('/test-ycloud', async (req, res) => {
    const apiKey = (process.env.YCLOUD_API_KEY || '').replace(/['"]/g, '').trim();
    const webhookSecretConfigured = !!(process.env.YCLOUD_WEBHOOK_SECRET || '').trim();

    if (!apiKey) {
        return res.json({
            success: true,
            result: { ok: false, error: 'YCLOUD_API_KEY no configurada', webhookSecretConfigured }
        });
    }

    try {
        const wabasRes = await axios.get('https://api.ycloud.com/v2/whatsapp/businessAccounts', {
            headers: { 'X-API-Key': apiKey },
            timeout: 8000
        });
        const wabas = (wabasRes.data?.items || []).map(w => ({
            id: w.id,
            name: w.name,
            accountReviewStatus: w.accountReviewStatus
        }));
        return res.json({
            success: true,
            result: { ok: true, wabasOnAccount: wabas, webhookSecretConfigured }
        });
    } catch (err) {
        console.error('[test-ycloud] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: {
                ok: false,
                error: err?.response?.data?.message || err?.response?.data?.error || err.message,
                webhookSecretConfigured
            }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE ZERNIO (solo SUPERADMIN)
// ==========================================
// 10 septiembre 2026: el dueño reportó un 500 real en
// POST /api/saas/zernio/oauth/start al tocar "CONECTAR" para Instagram --
// mismo patrón que test-telegram/test-discord/test-telnyx: en producción
// el mensaje que llega al navegador está deliberadamente genérico
// (safeError() en producción, ver zernioConnectAdmin.js), así que no hay
// forma de saber desde el cliente si el problema es ZERNIO_API_KEY
// ausente/inválida, la cuenta de Zernio sin verificar/sin saldo, o un
// error real del lado de Zernio. Se reusa ensureZernioProfile() -- el
// MISMO código que corre en producción para cualquier tenant real, contra
// un tenant diagnóstico fijo -- así se prueba la ruta real (incluida la
// llamada a POST /v1/profiles de Zernio) en vez de inventar un endpoint
// de prueba paralelo. Idempotente: solo crea el profile en Zernio la
// primera vez, después lo reusa (mismo comportamiento real para
// cualquier tenant que ya tenga un profile guardado).
router.get('/test-zernio', async (req, res) => {
    const { getZernioApiKey, ensureZernioProfile, getZernioAuthorizationUrl } = require('../../utils/zernioConnect');
    const apiKey = getZernioApiKey();

    if (!apiKey) {
        return res.json({ success: true, result: { ok: false, error: 'ZERNIO_API_KEY no configurada' } });
    }

    const DIAGNOSTIC_TENANT_ID = 'system_diagnostic_zernio';
    const db = supabaseAdmin || supabase;
    let profileId;

    try {
        profileId = await ensureZernioProfile(db, DIAGNOSTIC_TENANT_ID);
    } catch (err) {
        const detail = err?.response?.data?.error || err?.response?.data?.message || err.message;
        console.error('[test-zernio] falló creando/leyendo el profile:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: { ok: false, step: 'ensureZernioProfile', error: detail, httpStatus: err?.response?.status || null }
        });
    }

    // 10 septiembre 2026: el paso anterior (profile) puede andar bien y el
    // problema real estar acá -- Zernio puede exigir habilitar cada
    // plataforma (WhatsApp/Instagram/Facebook) por separado en su propio
    // dashboard, aunque la API key en sí sea válida (ya confirmado por el
    // registro real del webhook). Se prueban las 3 para no adivinar cuál.
    const platformResults = {};
    for (const platform of ['whatsapp', 'instagram', 'facebook']) {
        try {
            const authUrl = await getZernioAuthorizationUrl({
                req, profileId, platform, state: 'diagnostic-state-no-usar'
            });
            platformResults[platform] = { ok: true, authUrlSample: authUrl.slice(0, 60) + '...' };
        } catch (err) {
            const detail = err?.response?.data?.error || err?.response?.data?.message || err.message;
            console.error(`[test-zernio] falló getZernioAuthorizationUrl(${platform}):`, err?.response?.status, err?.response?.data || err.message);
            platformResults[platform] = { ok: false, error: detail, httpStatus: err?.response?.status || null };
        }
    }

    return res.json({ success: true, result: { ok: true, profileId, platforms: platformResults } });
});

// ── Diagnóstico + reparación del webhook de Meta (25 jul 2026) ──────────────
// El panel de webhooks de Meta puede quedar inaccesible por permisos de la
// cuenta/Business. Esta ruta consulta y (re)suscribe el webhook a nivel de
// APP directamente por la Graph API, usando el app access token
// (`{app_id}|{app_secret}`) -- no depende del panel. SUPERADMIN-only (ya
// gateado por el mount de /api/admin).
// 29 agosto 2026: registro del webhook de Zernio -- a diferencia de Meta
// (donde uno se suscribe por objeto/página), Zernio tiene un único webhook
// por cuenta (POST/PUT /v1/webhooks/settings) que recibe eventos de TODAS
// las plataformas conectadas (WhatsApp/Instagram/Facebook). Idempotente:
// si ya existe un webhook apuntando a nuestra URL, lo actualiza (PUT) en
// vez de crear uno duplicado -- re-ejecutable sin efectos secundarios,
// mismo criterio que meta-webhook-fix.
router.post('/zernio-webhook-register', async (req, res) => {
    const apiKey = (process.env.ZERNIO_API_KEY || '').replace(/['"]/g, '').trim();
    const secret = (process.env.ZERNIO_WEBHOOK_SECRET || '').replace(/['"]/g, '').trim();
    const BASE = (process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com').replace(/\/+$/, '');
    const ZERNIO_API_BASE = 'https://zernio.com/api/v1';
    const callbackUrl = `${BASE}/api/webhooks/zernio`;

    if (!apiKey) {
        return res.status(500).json({ error: 'ZERNIO_API_KEY no configurada en el servidor' });
    }
    if (!secret) {
        return res.status(500).json({ error: 'ZERNIO_WEBHOOK_SECRET no configurada en el servidor (hace falta para registrar el webhook)' });
    }

    const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
    const out = { callbackUrl };

    try {
        const listRes = await axios.get(`${ZERNIO_API_BASE}/webhooks/settings`, { headers, timeout: 15000 });
        const existing = (listRes.data?.webhooks || []).find(w => w.url === callbackUrl);
        out.existing = existing ? { _id: existing._id, isActive: existing.isActive, events: existing.events } : null;

        const payload = {
            name: 'ALEX IO - mensajes',
            url: callbackUrl,
            secret,
            events: ['message.received'],
            isActive: true
        };

        let result;
        if (existing) {
            const putRes = await axios.put(`${ZERNIO_API_BASE}/webhooks/settings`, { _id: existing._id, ...payload }, { headers, timeout: 15000 });
            result = { action: 'updated', webhook: putRes.data?.webhook };
        } else {
            const postRes = await axios.post(`${ZERNIO_API_BASE}/webhooks/settings`, payload, { headers, timeout: 15000 });
            result = { action: 'created', webhook: postRes.data?.webhook };
        }

        out.result = result;
        console.log(`[ZERNIO-WEBHOOK-REGISTER] ✅ ${result.action} -- ${callbackUrl}`);
        res.json({ success: true, ...out });
    } catch (err) {
        const detail = err.response?.data?.error || err.response?.data?.message || err.message;
        console.error('[ZERNIO-WEBHOOK-REGISTER] Error:', detail);
        res.status(502).json({ error: 'Error registrando el webhook en Zernio', detail: safeError(err, detail), ...out });
    }
});

router.post('/meta-webhook-fix', async (req, res) => {
    const APP_ID = (process.env.META_APP_ID || process.env.FB_APP_ID || '').replace(/['"]/g, '').trim();
    const APP_SECRET = (process.env.META_APP_SECRET || process.env.FB_APP_SECRET || '').replace(/['"]/g, '').trim();
    const VERIFY_TOKEN = (process.env.META_VERIFY_TOKEN || process.env.FB_VERIFY_TOKEN || '').replace(/['"]/g, '').trim();
    const BASE = (process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com').replace(/\/+$/, '');
    const V = 'v19.0';
    const out = { appId: APP_ID ? APP_ID.slice(0, 6) + '…' : null, steps: [] };

    if (!APP_ID || !APP_SECRET) {
        return res.status(500).json({ error: 'META_APP_ID o META_APP_SECRET no configurados' });
    }
    if (!VERIFY_TOKEN) {
        return res.status(500).json({ error: 'META_VERIFY_TOKEN no configurado (hace falta para registrar el webhook)' });
    }
    const appToken = `${APP_ID}|${APP_SECRET}`;

    // Config por objeto: page (Messenger) e instagram
    const targets = [
        { object: 'page',      callback: `${BASE}/api/webhooks/messenger`, fields: 'messages,messaging_postbacks,message_reactions' },
        { object: 'instagram', callback: `${BASE}/api/webhooks/instagram`, fields: 'messages,messaging_postbacks' }
    ];

    try {
        // 1. Estado actual
        try {
            const cur = await axios.get(`https://graph.facebook.com/${V}/${APP_ID}/subscriptions`, {
                params: { access_token: appToken }, timeout: 10000
            });
            out.current = (cur.data.data || []).map(s => ({ object: s.object, callback_url: s.callback_url, active: s.active, fields: (s.fields || []).map(f => f.name || f) }));
        } catch (e) {
            out.currentError = e.response?.data?.error?.message || e.message;
        }

        // 2. (Re)suscribir cada objeto
        out.applied = [];
        for (const t of targets) {
            try {
                const r = await axios.post(`https://graph.facebook.com/${V}/${APP_ID}/subscriptions`, null, {
                    params: {
                        object: t.object,
                        callback_url: t.callback,
                        verify_token: VERIFY_TOKEN,
                        fields: t.fields,
                        access_token: appToken
                    },
                    timeout: 15000
                });
                out.applied.push({ object: t.object, callback: t.callback, ok: r.data?.success === true, raw: r.data });
            } catch (e) {
                out.applied.push({ object: t.object, callback: t.callback, ok: false, error: e.response?.data?.error?.message || e.message });
            }
        }

        // 3. Re-suscribir cada página guardada a su app (page-level)
        out.pages = [];
        try {
            const { decrypt } = require('../../utils/encryptionHelper');
            const { data: sessions } = await supabaseAdmin
                .from('whatsapp_sessions')
                .select('external_mapping_key, credentials_encrypted, provider')
                .eq('provider', 'messenger');
            for (const s of (sessions || [])) {
                let pageToken = null;
                try { pageToken = JSON.parse(decrypt(s.credentials_encrypted)).pageAccessToken; } catch (e) {}
                if (!pageToken) { out.pages.push({ page: s.external_mapping_key, ok: false, error: 'no page token' }); continue; }
                try {
                    const pr = await axios.post(`https://graph.facebook.com/${V}/${s.external_mapping_key}/subscribed_apps`, null, {
                        params: { access_token: pageToken, subscribed_fields: 'messages,messaging_postbacks,message_reactions' }, timeout: 10000
                    });
                    out.pages.push({ page: s.external_mapping_key, ok: pr.data?.success === true });
                } catch (e) {
                    out.pages.push({ page: s.external_mapping_key, ok: false, error: e.response?.data?.error?.message || e.message });
                }
            }
        } catch (e) {
            out.pagesError = e.message;
        }

        res.json({ success: true, result: out });
    } catch (err) {
        res.status(500).json({ error: safeError(err), result: out });
    }
});

// ==========================================
// DIAGNÓSTICO DE DEEP LINKS DE CANALES (solo SUPERADMIN) -- 29 julio 2026
// ==========================================
// Un token de Telegram real (formato uuid_hex) dejó de verificar en
// producción -- en vez de seguir adivinando por qué (secreto rotado
// entre generación y verificación, JWT_SECRET distinto entre los 2
// workers de Render, un enlace viejo guardado, etc.), este endpoint
// corre create+verify DENTRO del mismo proceso que atiende el webhook
// real, así que confirma con evidencia real y en vivo si el problema es
// de auto-consistencia del proceso actual o si es un token realmente
// desactualizado. Nunca expone el secreto en sí.
router.get('/test-channel-token', async (req, res) => {
    const { createChannelStartToken, verifyChannelStartToken } = require('../../utils/channelLinkToken');
    const { token, channel = 'telegram', tenantId } = req.query;
    const out = {};

    // Ronda 1: generar un token AHORA MISMO en este proceso y verificarlo
    // de inmediato -- si esto falla, el bug es de auto-consistencia
    // interna (create y verify usando secretos distintos dentro del
    // MISMO request), no de un secreto rotado entre momentos distintos.
    try {
        const testTenantId = tenantId || req.tenant.id;
        const freshToken = createChannelStartToken({ tenantId: testTenantId, channel });
        const freshVerified = verifyChannelStartToken(freshToken, channel);
        out.selfConsistencyCheck = {
            generated: freshToken,
            verified: freshVerified,
            ok: !!freshVerified && freshVerified.tenantId === testTenantId
        };
    } catch (err) {
        out.selfConsistencyCheck = { error: safeError(err) };
    }

    // Ronda 2: si se pasó un token real (ej. el que un cliente pegó en
    // Telegram), verificarlo contra el secreto REAL de este proceso, en
    // vivo -- sin necesitar que el cliente mande otro mensaje real.
    if (token) {
        try {
            const verified = verifyChannelStartToken(token, channel);
            out.tokenCheck = {
                token,
                verified,
                ok: !!verified
            };
        } catch (err) {
            out.tokenCheck = { token, error: safeError(err) };
        }
    }

    out.hostname = require('os').hostname();
    res.json({ success: true, result: out });
});

// ==========================================
// DIAGNÓSTICO DE SYNC CRM EXTERNO (solo SUPERADMIN)
// ==========================================
// 18 julio 2026: para confirmar en vivo si el token de HubSpot/GHL que un
// tenant guardó desde el dashboard realmente funciona contra la API real
// (no solo que se haya guardado bien encriptado) -- crea/actualiza un
// contacto de PRUEBA claramente marcado (nombre "ALEX IO TEST -- Borrar",
// teléfono ficticio) para que el dueño lo pueda encontrar y borrar
// después. El token nunca sale de este endpoint ni se loguea.
router.post('/test-crm-sync', async (req, res) => {
    const { instanceId } = req.body || {};
    if (!instanceId) return res.status(400).json({ error: 'instanceId es requerido' });

    try {
        const { data: session, error: sessErr } = await supabaseAdmin
            .from('whatsapp_sessions')
            .select('credentials_encrypted')
            .eq('instance_id', instanceId)
            .maybeSingle();

        if (sessErr || !session) return res.status(404).json({ error: 'Instancia no encontrada' });
        if (!session.credentials_encrypted) {
            return res.json({ hubspot: { ok: false, error: 'Sin credenciales guardadas para esta instancia' }, ghl: { ok: false, error: 'Sin credenciales guardadas para esta instancia' } });
        }

        const { decrypt } = require('../../utils/encryptionHelper');
        let creds;
        try {
            creds = JSON.parse(decrypt(session.credentials_encrypted));
        } catch (e) {
            return res.status(500).json({ error: `No se pudo desencriptar las credenciales: ${e.message}` });
        }

        const testPhone = '549110000' + String(Math.floor(1000 + Math.random() * 9000));
        const testLead = { name: 'ALEX IO TEST -- Borrar', email: null, temperature: 'WARM', summary: `Contacto de prueba generado por el diagnóstico de conector, ${new Date().toISOString()}. Podés borrar este contacto sin problema.` };

        const results = {};

        if (creds.hubspotAccessToken) {
            try {
                const HubspotService = require('../../services/hubspotService');
                const contactId = await HubspotService.syncContact(testPhone, testLead, creds.hubspotAccessToken);
                results.hubspot = contactId
                    ? { ok: true, contactId, phone: testPhone }
                    : { ok: false, error: 'syncContact devolvió null -- token inválido o error de API (ver logs del servidor)' };
            } catch (e) {
                results.hubspot = { ok: false, error: e.response?.data?.message || e.message };
            }
        } else {
            results.hubspot = { ok: false, error: 'Sin token de HubSpot configurado para esta instancia' };
        }

        if (creds.ghlAccessToken) {
            try {
                const GoHighLevelServiceV2 = require('../../services/goHighLevelServiceV2');
                const result = await GoHighLevelServiceV2.syncContact(testPhone, testLead, creds);
                results.ghl = result
                    ? { ok: true, phone: testPhone, contactId: result.contactId, version: 'v2' }
                    : { ok: false, error: 'syncContact devolvió null -- token inválido/vencido o error de API (ver logs del servidor)', version: 'v2' };
            } catch (e) {
                results.ghl = { ok: false, error: e.response?.data?.message || e.message, version: 'v2' };
            }
        } else if (creds.ghlApiKey) {
            try {
                const GoHighLevelService = require('../../services/goHighLevelService');
                await GoHighLevelService.syncContact(testPhone, testLead, creds.ghlApiKey);
                results.ghl = { ok: true, phone: testPhone, version: 'v1' };
            } catch (e) {
                results.ghl = { ok: false, error: e.response?.data?.message || e.message, version: 'v1' };
            }
        } else {
            results.ghl = { ok: false, error: 'Sin conexión de GoHighLevel configurada para esta instancia (ni v1 ni v2)' };
        }

        res.json(results);
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

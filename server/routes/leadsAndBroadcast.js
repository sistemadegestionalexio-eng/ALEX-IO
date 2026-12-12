const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { supabaseAdmin: supabase } = require('../services/supabaseClient');
const { loadInstanceConfig } = require('../services/instanceLoader');
const campaignQueueService = require('../services/campaignQueueService');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { hasAddon } = require('../services/addonAccess');
const { isChannelAllowedForPlan, hasPremiumChannelFields } = require('../utils/planChannelGate');
const { getBotLimit, countTenantBots } = require('../utils/planBotLimit');
const { raise_platform_alert } = require('../utils/platformAlerts');

// 20 agosto 2026 (auditoría STRIDE, Information Disclosure): los catch de
// este archivo devolvían err.message (y en un caso, code/details/hint de
// Postgrest completos) crudo al cliente -- mismo patrón ya corregido en
// saas.js/superadmin.js/adminRoutes.js/appointments.js.
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

const hasCampaignsAddon = (req) => hasAddon(req, 'campaigns_purchased');

// CP2/CP3 (12 dic 2026): el comentario de campaignQueueService.js ya
// nombraba "la puerta de duplicado de CP2" -- los fixes existentes (CP1/
// CP5/CP6) cierran las puertas DESPUÉS del enqueue (reintentos de Bull,
// jobs 'stalled'), pero nunca lo que puede duplicar ANTES de encolar:
//   1. El mismo teléfono repetido dos veces en `recipients` (ej. una
//      lista de leads cargada de un CSV con duplicados, o dos segmentos
//      de audiencia que se solapan) -- sin dedup, se encola y se cobra
//      dos veces por la MISMA persona real.
//   2. Un doble-click en "Enviar Campaña", o un reintento de red del
//      frontend, repite el request COMPLETO -- sin nada que lo detecte,
//      se crea una campaña nueva y se cobran créditos de nuevo por el
//      mismo envío exacto.
// Dedup (1) se resuelve con un Set sobre el teléfono normalizado, en el
// propio handler (abajo). Para (2) y para CP3 (throttle de CREACIÓN de
// campañas, distinto del throttle de ENVÍO por mensaje que ya existe vía
// computeAntiBanDelay/campaign_lock) alcanza con un caché en memoria --
// crear una campaña es una acción rara/grande, no de alta frecuencia
// como el webhook de WebChat, así que perder este caché en un restart
// (mismo criterio ya aceptado acá mismo para `campaign_lock` de Redis)
// es un riesgo aceptable.
const recentCampaignSignatures = new Map(); // key: tenantId -> { hash, campaignId, at }
const campaignCreateAttempts = new Map();   // key: tenantId -> { count, windowStart }
const CAMPAIGN_DUPLICATE_WINDOW_MS = 30_000;      // 30s -- cubre doble-click/reintento de red real
const CAMPAIGN_CREATE_RATE_WINDOW_MS = 10_000;    // 10s
const CAMPAIGN_CREATE_RATE_MAX = 1;               // 1 creación de campaña cada 10s por tenant

setInterval(() => {
    const now = Date.now();
    for (const [key, v] of recentCampaignSignatures) {
        if (now - v.at > CAMPAIGN_DUPLICATE_WINDOW_MS) recentCampaignSignatures.delete(key);
    }
    for (const [key, v] of campaignCreateAttempts) {
        if (now - v.windowStart > CAMPAIGN_CREATE_RATE_WINDOW_MS) campaignCreateAttempts.delete(key);
    }
}, 15_000).unref();

function checkCampaignCreateRateLimit(tenantId) {
    const now = Date.now();
    const bucket = campaignCreateAttempts.get(tenantId) || { count: 0, windowStart: now };
    if (now - bucket.windowStart > CAMPAIGN_CREATE_RATE_WINDOW_MS) {
        bucket.count = 0;
        bucket.windowStart = now;
    }
    bucket.count++;
    campaignCreateAttempts.set(tenantId, bucket);
    return bucket.count <= CAMPAIGN_CREATE_RATE_MAX;
}

// Dedupe por teléfono normalizado -- se queda con la PRIMERA aparición
// (conserva nombre/tag/temp de esa primera entrada). Devuelve también
// cuántos se descartaron, para loguear/informar. Tolera que un ítem sea
// un string suelto (solo el teléfono) en vez de un objeto {phone,...} --
// el resto del pipeline (enqueueCampaignMessage/campaignQueueService.js)
// siempre lee `recipient.phone`, así que un string se normaliza acá a
// {phone: ese string} para no romper esa lectura más abajo.
function dedupeRecipientsByPhone(recipients) {
    const seen = new Set();
    const deduped = [];
    let duplicates = 0;
    for (const r of recipients) {
        const obj = (typeof r === 'string') ? { phone: r } : (r || {});
        const normalized = String(obj.phone || '').replace(/\D/g, '');
        if (!normalized) continue; // sin teléfono utilizable -- se descarta, no es un "duplicado"
        if (seen.has(normalized)) { duplicates++; continue; }
        seen.add(normalized);
        deduped.push(obj);
    }
    return { deduped, duplicates };
}

// Firma estable del contenido real de la campaña (no del timestamp) --
// dos requests con el mismo tenant+instancia+mensaje+destinatarios
// (sin importar el orden en que vinieron) producen la misma firma.
function computeCampaignSignature({ tenantId, instanceId, message, mediaUrl, mediaType, isTemplate, phones }) {
    const sortedPhones = [...phones].sort().join(',');
    const raw = JSON.stringify({ tenantId, instanceId, message, mediaUrl: mediaUrl || '', mediaType: mediaType || '', isTemplate: !!isTemplate, sortedPhones });
    return crypto.createHash('sha256').update(raw).digest('hex');
}

// Si el mismo tenant mandó la MISMA campaña (misma firma) hace menos de
// CAMPAIGN_DUPLICATE_WINDOW_MS, devuelve el campaignId ya creado en vez
// de dejar pasar una creación nueva -- cubre doble-click y reintento de
// red del frontend sin requerir ningún cambio ahí.
function checkDuplicateCampaignSubmission(tenantId, signature) {
    const prev = recentCampaignSignatures.get(tenantId);
    if (prev && prev.hash === signature && Date.now() - prev.at < CAMPAIGN_DUPLICATE_WINDOW_MS) {
        return prev.campaignId;
    }
    return null;
}

function rememberCampaignSignature(tenantId, signature, campaignId) {
    recentCampaignSignatures.set(tenantId, { hash: signature, campaignId, at: Date.now() });
}

// 2 sep 2026: tope gratis del "Plan Closer" (sección 128, CLAUDE.md) --
// leads cumulativos, no por campaña. Confirmado por el dueño.
const CLOSER_FREE_LEAD_CAP = 2000;

// Escalera de 3 niveles (FREE/STARTER, PRO, ENTERPRISE). Bloquea si piden
// un canal por `channel`/`provider` que supera el nivel del tenant, o si
// intentan colar credenciales de un canal de nivel más alto (d360ApiKey,
// meta_access_token, discordToken, etc.) aunque el `channel` declarado
// sea uno permitido. Devuelve true (y ya respondió 403) si hay que
// cortar la request acá.
function blockPremiumChannelForFreePlan(req, res) {
    const requestedChannel = req.body?.channel || req.body?.provider;
    const plan = req.tenant?.plan;
    const blocked = !isChannelAllowedForPlan(requestedChannel, plan) || hasPremiumChannelFields(req.body, plan);

    if (blocked) {
        res.status(403).json({
            error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
            code: 'INSUFFICIENT_PLAN'
        });
    }
    return blocked;
}

// 21 agosto 2026: acá vivía una función local `getInstanceConfig()`
// (idéntica, copy-pasteada, a la que había en campaignQueueService.js) que
// leía `bot_configs.channel` -- columna que nunca existió (la migración
// real de bot_configs agregó `provider`, no `channel`) -- así que cuando
// el mapa en memoria `clientConfigs` no tenía la instancia (justo después
// de un reinicio del backend, el caso más probable), el fallback siempre
// resolvía 'baileys' sin importar el proveedor real, y nunca desencriptaba
// credenciales (config.credentials quedaba undefined). Reemplazada por
// loadInstanceConfig() (instanceLoader.js), el resolver real ya usado por
// followUpAgentService.js/messageRouter.js: lee whatsapp_sessions.provider
// (la fuente de verdad real en todo el resto del proyecto) y desencripta
// credentials_encrypted en config.credentials, la forma exacta que
// adapterFactory.getAdapter() espera para cada proveedor no-baileys.

// --- GET /api/saas/bots ---
router.get('/bots', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { data: sessions, error } = await supabase
            .from('whatsapp_sessions')
            .select('*')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false });

        if (error) throw error;
        const { decrypt } = require('../utils/encryptionHelper');
        res.json({ bots: (sessions || []).map(s => {
            let creds = {};
            if (s.credentials_encrypted) {
                try { creds = JSON.parse(decrypt(s.credentials_encrypted)); } catch(e) {}
            }
            return { 
                id: s.instance_id, 
                instance_id: s.instance_id,
                name: s.company_name, 
                status: s.status, 
                provider: s.provider,
                voice_enabled: s.voice_enabled,
                industry: s.industry,
                objective: s.objective,
                total_messages: s.total_messages || 0,
                company_name: s.company_name,
                customPrompt: s.custom_prompt,
                target_language: s.target_language,
                voice: s.voice,
                // 17 julio 2026: antes se devolvía el token real desencriptado
                // (hubspotAccessToken/ghlApiKey) para rellenar el input del
                // dashboard -- exponía el secreto real en cada carga de página
                // y además generaba confusión real (el input password mostraba
                // puntitos, indistinguibles de "recién tipeado" vs "guardado de
                // verdad"). Ahora solo se manda si está conectado o no; el valor
                // real nunca vuelve a salir del servidor una vez guardado.
                hubspotConnected: !!creds.hubspotAccessToken,
                ghlConnected: !!(creds.ghlApiKey || creds.ghlAccessToken),
                ghlVersion: creds.ghlAccessToken ? 'v2' : (creds.ghlApiKey ? 'v1' : null)
            };
        }),
        // 20 julio 2026: límite de bots por plan -- se manda junto a la
        // lista para que el dashboard pueda mostrar "2/3 bots" y
        // deshabilitar "Crear bot" sin depender de un endpoint aparte.
        botLimit: getBotLimit(req.tenant?.plan),
        botCount: (sessions || []).length
        });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// --- GET /api/saas/messages ---
router.get('/messages', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { instance_id, remote_jid, limit = 50 } = req.query;

        let query = supabase
            .from('messages')
            .select('id, instance_id, tenant_id, remote_jid, direction, message_type, content, created_at')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false })
            .limit(Number(limit));

        if (instance_id) query = query.eq('instance_id', instance_id);
        if (remote_jid) query = query.eq('remote_jid', remote_jid);

        const { data, error } = await query;
        if (error) throw error;

        res.json({ success: true, messages: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// --- POST /api/saas/bots ---
router.post('/bots', async (req, res) => {
    if (blockPremiumChannelForFreePlan(req, res)) return;
    try {
        const tenantId = req.tenant.id;

        // 20 julio 2026: límite de cantidad de bots por plan -- este
        // endpoint SIEMPRE crea un instanceId nuevo (crypto.randomUUID()),
        // nunca reconecta uno existente, así que cada llamada exitosa es
        // "un bot más" sin ambigüedad.
        const botLimit = getBotLimit(req.tenant?.plan);
        const currentBotCount = await countTenantBots(supabase, tenantId);
        if (currentBotCount >= botLimit) {
            return res.status(403).json({
                error: `Tu plan permite hasta ${botLimit} bot${botLimit === 1 ? '' : 's'}. Actualizá tu plan en alexio.online para crear más.`,
                code: 'BOT_LIMIT_REACHED'
            });
        }

        const { name, prompt, tone, industry, objective, voice_enabled, channel, identity, strategy, target_language } = req.body;
        const instanceId = 'v5_' + crypto.randomUUID();

        // Insert into whatsapp_sessions
        const { data: session, error: sessErr } = await supabase
            .from('whatsapp_sessions')
            .insert({
                session_id: instanceId,
                instance_id: instanceId,
                key_type: 'metadata',
                key_id: 'status',
                value: '{}',
                tenant_id: tenantId,
                company_name: name || 'Nuevo Bot',
                provider: channel || 'baileys',
                status: 'pending',
                voice_enabled: voice_enabled || false,
                target_language: target_language || 'es',
                meta_access_token: req.body.accessToken,
                meta_phone_number_id: req.body.metaPhoneNumberId,
                dialog_api_key: req.body.d360ApiKey,
                custom_prompt: prompt || null,
                voice: req.body.voice || 'onyx',
                updated_at: new Date().toISOString()
            })
            .select()
            .single();

        if (sessErr) throw sessErr;

        // Insert into bot_configs (best-effort)
        try {
            await supabase.from('bot_configs').insert({
                instance_id: instanceId,
                tenant_id: tenantId,
                name: name || 'Nuevo Bot',
                custom_prompt: prompt,
                voice_enabled: voice_enabled || false,
                voice_provider: req.body.voice || 'onyx',
                provider: channel || 'baileys',
                discord_token: req.body.discordToken,
                tiktok_token: req.body.tiktokAccessToken,
                tiktok_seller_id: req.body.tiktokSellerId,
                manychat_token: req.body.manychatToken
            });
        } catch (cfgErr) {
            console.warn('[BOTS] bot_configs insert failed (non-critical):', cfgErr.message);
        }

        // Insert into bots table (best-effort)
        try {
            await supabase.from('bots').insert({
                name: name || 'Nuevo Bot',
                prompt: prompt,
                tone: tone,
                industry: industry,
                objective: objective,
                voice_enabled: voice_enabled || false,
                tenant_id: tenantId
            });
        } catch (botErr) {
            console.warn('[BOTS] bots insert failed (non-critical):', botErr.message);
        }

        res.json({ 
            success: true, 
            bot: { 
                id: instanceId, 
                instance_id: instanceId, 
                name: name || 'Nuevo Bot', 
                status: 'pending' 
            } 
        });
    } catch (err) {
        console.error('❌ [BOTS_CREATE_FATAL] Error detailed:', {
            message: err.message,
            code: err.code,
            details: err.details,
            hint: err.hint,
            stack: err.stack
        });
        res.status(500).json(
            isProd
                ? { error: safeError(err) }
                : { error: err.message, code: err.code, details: err.details }
        );
    }
});

// --- PUT /api/saas/bots/:id ---
router.put('/bots/:id', async (req, res) => {
    if (blockPremiumChannelForFreePlan(req, res)) return;
    try {
        const tenantId = req.tenant.id;
        const botId = req.params.id;
        const updates = req.body;

        // Verify bot session ownership against whatsapp_sessions
        const { data: ownedSession, error: checkErr } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('instance_id', botId)
            .eq('tenant_id', tenantId)
            .maybeSingle();

        if (checkErr || !ownedSession) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        // Get matching bot_id UUID from bot_configs (for best-effort update of the bots table)
        let botUuid = null;
        try {
            const { data: bridgeConfig, error: bridgeError } = await supabase
                .from('bot_configs')
                .select('bot_id')
                .eq('instance_id', botId)
                .maybeSingle();

            if (bridgeError) {
                console.error('[BOTS] Error buscando bot_configs:', bridgeError.message);
            }

            if (!bridgeConfig?.bot_id) {
                console.warn('[BOTS] Sin bot_configs correspondiente para instance_id:', botId, '— se omite el update de la tabla bots');
            } else {
                botUuid = bridgeConfig.bot_id;
            }
        } catch (e) {
            console.error('[BOTS] Exception buscando bot_configs:', e.message);
        }

        // Update whatsapp_sessions
        const sessionUpdate = {};
        if (updates.name) sessionUpdate.company_name = updates.name;
        if (updates.provider) sessionUpdate.provider = updates.provider;
            if (updates.voice_enabled !== undefined) sessionUpdate.voice_enabled = updates.voice_enabled;
            if (updates.accessToken) sessionUpdate.meta_access_token = updates.accessToken;
            if (updates.metaPhoneNumberId) sessionUpdate.meta_phone_number_id = updates.metaPhoneNumberId;
            // Handle both camelCase and snake_case for keys
        const d360Key = updates.d360ApiKey || updates.d360_api_key;
        if (d360Key) sessionUpdate.dialog_api_key = d360Key;
        
        const metaToken = updates.meta_access_token || updates.access_token || updates.accessToken;
        if (metaToken) sessionUpdate.meta_access_token = metaToken;

        const metaPhoneId = updates.meta_phone_number_id || updates.phone_number_id || updates.metaPhoneNumberId;
        if (metaPhoneId) sessionUpdate.meta_phone_number_id = metaPhoneId;
            if (updates.target_language) sessionUpdate.target_language = updates.target_language;
            if (updates.prompt !== undefined) sessionUpdate.custom_prompt = updates.prompt;
            if (updates.voice) sessionUpdate.voice = updates.voice;

            // Handle CRM Connectors Encryption
            if (updates.hubspotAccessToken !== undefined || updates.ghlApiKey !== undefined) {
                const { data: sess } = await supabase.from('whatsapp_sessions').select('credentials_encrypted').eq('instance_id', botId).single();
                const { encrypt, decrypt } = require('../utils/encryptionHelper');
                let currentCreds = {};
                if (sess && sess.credentials_encrypted) {
                    try { currentCreds = JSON.parse(decrypt(sess.credentials_encrypted)); } catch(e) {}
                }
                if (updates.hubspotAccessToken !== undefined) currentCreds.hubspotAccessToken = updates.hubspotAccessToken;
                if (updates.ghlApiKey !== undefined) currentCreds.ghlApiKey = updates.ghlApiKey;
                sessionUpdate.credentials_encrypted = encrypt(JSON.stringify(currentCreds));
            }

            console.log(`[BOTS] Attempting to update session ${botId} for tenant ${tenantId}`, sessionUpdate);

            if (Object.keys(sessionUpdate).length > 0) {
                let sessionPayload = { ...sessionUpdate };
                let sessionAttempt = 0;

                while (Object.keys(sessionPayload).length > 0 && sessionAttempt < 3) {
                    const { error } = await supabase
                        .from('whatsapp_sessions')
                        .update(sessionPayload)
                        .eq('instance_id', botId)
                        .eq('tenant_id', tenantId);
                    
                    if (!error) {
                        console.log(`[BOTS] Session ${botId} updated successfully.`);
                        break;
                    }

                    const missingCol = error.message?.match(/column "([^"]+)" of relation "whatsapp_sessions" does not exist/i)?.[1] ||
                                     error.message?.match(/Could not find the '([^']+)' column/i)?.[1];
                    
                    if (missingCol && sessionPayload[missingCol] !== undefined) {
                        console.warn(`[BOTS] whatsapp_sessions schema drift: missing ${missingCol}. Retrying...`);
                        delete sessionPayload[missingCol];
                        sessionAttempt++;
                    } else {
                        console.error(`[BOTS] Supabase session update fatal error:`, error);
                        throw error;
                    }
                }
            }

        // Update bot_configs (best-effort)
        try {
            const configUpdate = {};
            if (updates.prompt !== undefined) configUpdate.custom_prompt = updates.prompt;
            if (updates.voice_enabled !== undefined) configUpdate.voice_enabled = updates.voice_enabled;
            if (updates.voice) configUpdate.voice_provider = updates.voice;
            if (updates.provider) configUpdate.provider = updates.provider;
            if (updates.discordToken) configUpdate.discord_token = updates.discordToken;
            if (updates.tiktokAccessToken) configUpdate.tiktok_token = updates.tiktokAccessToken;
            if (updates.tiktokSellerId) configUpdate.tiktok_seller_id = updates.tiktokSellerId;
            if (updates.manychatToken) configUpdate.manychat_token = updates.manychatToken;
            if (updates.hotLeadCriteria !== undefined) configUpdate.hot_lead_criteria = updates.hotLeadCriteria;
            
            if (Object.keys(configUpdate).length > 0) {
                let payload = { ...configUpdate };
                let attempt = 0;

                while (Object.keys(payload).length > 0 && attempt < 5) {
                    const { error: cfgErr } = await supabase
                        .from('bot_configs')
                        .update(payload)
                        .eq('instance_id', botId);

                    if (!cfgErr) {
                        console.log(`[BOTS] bot_configs ${botId} updated successfully.`);
                        break;
                    }

                    const missingColumn = cfgErr.message?.match(/Could not find the '([^']+)' column/i)?.[1];
                    if (missingColumn && payload[missingColumn] !== undefined) {
                        console.warn(`[BOTS] bot_configs schema drift detected. Retrying without column: ${missingColumn}`);
                        delete payload[missingColumn];
                        attempt += 1;
                        continue;
                    }

                    console.warn('[BOTS] bot_configs update failed:', cfgErr.message);
                    break;
                }
            }
        } catch (e) {
            console.warn('[BOTS] bot_configs update failed:', e.message);
        }

        // Update core bots table (best-effort)
        try {
            const botUpdate = {};
            if (updates.name) botUpdate.name = updates.name;
            if (updates.prompt) botUpdate.prompt = updates.prompt;
            if (updates.industry) botUpdate.industry = updates.industry;
            if (updates.objective) botUpdate.objective = updates.objective;
            
            if (Object.keys(botUpdate).length > 0 && botUuid) {
                await supabase
                    .from('bots')
                    .update(botUpdate)
                    .eq('id', botUuid)
                    .eq('tenant_id', tenantId);
            }
        } catch (e) {
            console.warn('[BOTS] bots table update failed:', e.message);
        }

        // 🔱 Real-time Memory Sync (SRE-style)
        try {
            const whatsappSaas = require('../services/whatsappSaas');
            const clientConfigs = whatsappSaas?.clientConfigs;
            if (clientConfigs && clientConfigs.get) {
                const currentLive = clientConfigs.get(botId);
                if (currentLive) {
                    clientConfigs.set(botId, {
                        ...currentLive,
                        companyName: updates.name || currentLive.companyName,
                        customPrompt: updates.prompt || currentLive.customPrompt,
                        voiceEnabled: updates.voice_enabled !== undefined ? updates.voice_enabled : currentLive.voiceEnabled,
                        voice: updates.voice || currentLive.voice,
                        provider: updates.provider || currentLive.provider
                    });
                    console.log(`⚡ [LIVE SYNC] Configuración actualizada en memoria para ${botId}`);
                }
            }
        } catch (e) {
            console.warn('[BOTS] Live sync skipped:', e.message);
        }

        res.json({ success: true });
    } catch (err) {
        console.error('[BOTS] Update error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

// --- DELETE /api/saas/bots/:id ---
router.delete('/bots/:id', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const botId = req.params.id;

        // Verify bot session ownership against whatsapp_sessions
        const { data: ownedSession, error: checkErr } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('instance_id', botId)
            .eq('tenant_id', tenantId)
            .maybeSingle();

        if (checkErr || !ownedSession) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        console.log(`[BOTS] 🗑️ Deleting bot ${botId} for tenant ${tenantId}`);

        // Get matching bot_id UUID from bot_configs before deleting the configuration
        let botUuid = null;
        try {
            const { data: bridgeConfig, error: bridgeError } = await supabase
                .from('bot_configs')
                .select('bot_id')
                .eq('instance_id', botId)
                .maybeSingle();

            if (bridgeError) {
                console.error('[BOTS] Error buscando bot_configs:', bridgeError.message);
            }

            if (!bridgeConfig?.bot_id) {
                console.warn('[BOTS] Sin bot_configs correspondiente para instance_id:', botId, '— se omite la eliminación en la tabla bots');
            } else {
                botUuid = bridgeConfig.bot_id;
            }
        } catch (e) {
            console.error('[BOTS] Exception buscando bot_configs:', e.message);
        }

        // 1. Delete from whatsapp_sessions
        const { error } = await supabase
            .from('whatsapp_sessions')
            .delete()
            .eq('instance_id', botId)
            .eq('tenant_id', tenantId);

        if (error) throw error;

        // 2. Cleanup bot_configs (best-effort)
        try {
            await supabase.from('bot_configs').delete().eq('instance_id', botId);
        } catch (e) {
            console.warn('[BOTS] bot_configs delete failed (non-critical):', e.message);
        }

        // 3. Cleanup core bots table using UUID (best-effort)
        if (botUuid) {
            try {
                await supabase
                    .from('bots')
                    .delete()
                    .eq('id', botUuid)
                    .eq('tenant_id', tenantId);
                console.log(`[BOTS] ✅ Bot row successfully deleted from core bots table.`);
            } catch (e) {
                console.warn('[BOTS] core bots table delete failed (non-critical):', e.message);
            }
        }

        res.json({ success: true });
    } catch (err) {
        console.error('[BOTS] Delete error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});


// --- GET /api/saas/leads/tags ---
router.get('/leads/tags', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { data, error } = await supabase.rpc('get_lead_tags', { p_tenant_id: tenantId });
        if (error) throw error;
        res.json({ tags: (data || []).map(r => r.tag) });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// --- GET /api/saas/leads ---
router.get('/leads', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { bot, temp, tag, from, to } = req.query;

        let query = supabase
            .from('leads')
            .select('*')
            .eq('tenant_id', tenantId);

        if (bot && bot !== 'all') query = query.eq('instance_id', bot);
        if (temp && temp !== 'all') query = query.eq('temperature', temp);
        if (tag && tag !== 'all') query = query.contains('tags', [tag]);
        if (from) query = query.gte('updated_at', from);
        if (to) query = query.lte('updated_at', to);

        const { data, error } = await query.order('updated_at', { ascending: false }).limit(500);

        if (error) throw error;

        // Formatear para el frontend (CRM Pro Tab compatible)
        const leads = (data || []).map(l => ({
            id: l.id,
            phone: l.phone || (l.remote_jid ? l.remote_jid.split('@')[0] : ''),
            name: l.name,
            email: l.email,
            bot: l.instance_id,
            temp: l.temperature || 'COLD',
            temperature: l.temperature || 'COLD',
            score: l.score || 0,
            stage: l.stage || 'new',
            tags: l.tags || [],
            tag: l.tags ? l.tags[0] : null,
            summary: l.summary,
            lastMsg: l.last_message || l.summary || null,
            time: l.last_message_at || l.updated_at || null,
            remote_jid: l.remote_jid,
            created_at: l.created_at || l.updated_at,
            updated_at: l.updated_at
        }));

        res.json({ leads });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// --- Helper: persist campaign state to Supabase ---
async function saveCampaignState(campaignId, fields) {
    try {
        await supabase.from('campaigns').upsert({ id: campaignId, ...fields }, { onConflict: 'id' });
    } catch (e) {
        console.warn('[Campaign] Could not persist state to Supabase:', e.message);
    }
}

// --- GET /api/saas/campaigns/status ---
// Addon pago aparte (13 julio 2026) -- el frontend lo consulta antes de
// mostrar el builder de campañas o un candado.
router.get('/campaigns/status', async (req, res) => {
    try {
        const purchased = await hasCampaignsAddon(req);
        const payload = { purchased };

        // 2 sep 2026: info del tope gratis del Plan Closer -- el frontend
        // la usa para mostrar el progreso ANTES de que el tenant intente
        // mandar una campaña y reciba el 402 de /broadcast.
        if (req.tenant.closerMode) {
            const { data: bs } = await supabase
                .from('business_settings')
                .select('closer_free_leads_used, closer_paid_campaign_credits, closer_free_campaign_used')
                .eq('tenant_id', req.tenant.id)
                .maybeSingle();
            payload.closerMode = true;
            payload.closerFreeLeadsUsed = bs?.closer_free_leads_used || 0;
            payload.closerFreeLeadCap = CLOSER_FREE_LEAD_CAP;
            payload.closerPaidCampaignCredits = bs?.closer_paid_campaign_credits || 0;
            payload.closerFreeCampaignUsed = bs?.closer_free_campaign_used || false;
        }

        res.json(payload);
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// --- POST /api/saas/campaigns/closer-contact ---
// 2 sep 2026: teléfono + email de contacto que el closer deja al tocar el
// paywall (pagar $19 o aplicar como afiliado) -- pedido explícito del
// dueño, para poder hacer seguimiento comercial sin importar qué camino
// elija. No depende de estar en Modo Closer -- si alguien más lo llama,
// simplemente guarda el dato, sin efecto en el resto del sistema.
router.post('/campaigns/closer-contact', async (req, res) => {
    try {
        const { phone, email } = req.body;
        if (!phone || !email || typeof phone !== 'string' || typeof email !== 'string') {
            return res.status(400).json({ error: 'Teléfono y email son requeridos' });
        }
        const { error } = await supabase
            .from('business_settings')
            .upsert(
                { tenant_id: req.tenant.id, closer_contact_phone: phone.trim(), closer_contact_email: email.trim() },
                { onConflict: 'tenant_id' }
            );
        if (error) return res.status(500).json({ error: safeError(error) });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// --- POST /api/saas/broadcast ---
router.post('/broadcast', async (req, res) => {
    try {
        if (!(await hasCampaignsAddon(req))) {
            return res.status(403).json({
                error: 'Campañas de Growth es un addon pago. Contactá a soporte para activarlo en tu plan.',
                code: 'ADDON_NOT_PURCHASED'
            });
        }

        const tenantId = req.tenant.id;
        const { instanceId, recipients: rawRecipients, message, mediaUrl, mediaType, isTemplate, variants } = req.body;

        if (!instanceId || !rawRecipients || !Array.isArray(rawRecipients) || !message) {
            return res.status(400).json({ error: 'Faltan parámetros requeridos' });
        }
        if (rawRecipients.length === 0) {
            return res.status(400).json({ error: 'La lista de destinatarios está vacía' });
        }

        // CP2: dedup por teléfono normalizado -- sin esto, el mismo número
        // repetido en la lista (CSV sucio, segmentos de audiencia que se
        // solapan) se encola y se cobra dos veces por la misma persona real.
        const { deduped: recipients, duplicates: duplicatesDropped } = dedupeRecipientsByPhone(rawRecipients);
        if (recipients.length === 0) {
            return res.status(400).json({ error: 'Ningún destinatario tiene un teléfono válido.' });
        }

        // CP2: idempotencia -- si la MISMA campaña (mismo contenido real,
        // sin importar el orden de los destinatarios) ya se creó hace menos
        // de 30s para este tenant, devolvé esa campaña en vez de crear
        // (y cobrar) una nueva. Cubre doble-click y reintento de red real
        // sin requerir ningún cambio en el frontend. Corre ANTES del
        // throttle de abajo a propósito -- un reenvío idéntico no es la
        // creación "nueva" que CP3 quiere frenar, es la MISMA acción
        // repetida, y no debería chocar contra el rate limit.
        const campaignSignature = computeCampaignSignature({
            tenantId, instanceId, message, mediaUrl, mediaType, isTemplate,
            phones: recipients.map(r => String(r.phone || '').replace(/\D/g, ''))
        });
        const existingCampaignId = checkDuplicateCampaignSubmission(tenantId, campaignSignature);
        if (existingCampaignId) {
            return res.json({ success: true, campaignId: existingCampaignId, message: 'Campaña ya iniciada (envío repetido detectado, no se duplicó).', duplicate: true });
        }

        // CP3: throttle de CREACIÓN de campañas -- 1 cada 10s por tenant.
        // No reemplaza el pacing de ENVÍO (computeAntiBanDelay/campaign_lock,
        // que sigue intacto); esto frena la creación repetida de campañas
        // DISTINTAS (doble-click con cambios, script/loop de retry), no el
        // ritmo de los mensajes dentro de una.
        if (!checkCampaignCreateRateLimit(tenantId)) {
            return res.status(429).json({ error: 'Esperá unos segundos antes de lanzar otra campaña.', code: 'CAMPAIGN_CREATE_RATE_LIMITED' });
        }

        // Variantes de mensaje (1 sep 2026, pedido explícito del dueño: mandar
        // el mismo texto exacto a muchos destinatarios también dispara
        // bloqueos de WhatsApp) -- si no vienen variantes reales, cae al
        // `message` único de siempre, compatible con cualquier otro caller de
        // este endpoint que todavía no mande `variants`.
        let resolvedVariants = Array.isArray(variants)
            ? variants.map(v => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
            : [];
        if (resolvedVariants.length === 0) resolvedVariants = [message];
        if (resolvedVariants.length > 5) resolvedVariants = resolvedVariants.slice(0, 5);

        // 3 sep 2026 (rediseño Plan Closer): tenants en "Modo Closer" NO
        // usan el sistema de créditos por lead de abajo -- su modelo pasó
        // de "2.000 leads gratis cumulativos" a EXACTAMENTE 1 CAMPAÑA
        // GRATIS por registro (sin importar el tamaño de la lista). A
        // partir de la 2da campaña: $19 FLAT por campaña, o se convierten
        // en afiliados. Se resuelve ANTES del chequeo de créditos normal,
        // con un `return` temprano para no mezclar los dos sistemas de
        // cobro. `closer_free_leads_used`/`CLOSER_FREE_LEAD_CAP` se siguen
        // leyendo solo para exponerlos como dato histórico/analítico (ver
        // GET /campaigns/status) -- ya no deciden el gate.
        let closerUsingPaidPass = false;
        let creditsBalance = 0;
        if (req.tenant.closerMode) {
            const { data: bs, error: bsErr } = await supabase
                .from('business_settings')
                .select('closer_free_campaign_used, closer_paid_campaign_credits')
                .eq('tenant_id', tenantId)
                .maybeSingle();
            if (bsErr) return res.status(500).json({ error: safeError(bsErr) });

            const freeCampaignAlreadyUsed = bs?.closer_free_campaign_used || false;
            const paidCredits = bs?.closer_paid_campaign_credits || 0;

            if (freeCampaignAlreadyUsed) {
                if (paidCredits < 1) {
                    return res.status(402).json({
                        error: 'Ya usaste tu campaña de prueba gratis. Comprá un pase de campaña ($19) o aplicá como afiliado para seguir mandando campañas.',
                        code: 'CLOSER_PAYWALL',
                        freeCampaignUsed: true
                    });
                }
                closerUsingPaidPass = true;
            }
        } else {
            // Créditos de campaña -- recurso consumible comprado aparte ($49 cada
            // 1000, ver billingRoutes.js POST /buy-credits), distinto del addon de
            // arriba (que solo desbloquea la feature en sí). middleware/campaignLimit.js
            // existía para esto pero nunca se conectó a ninguna ruta y leía nombres
            // de campo que no coinciden con el body real (contacts/recipients_count
            // en vez de recipients) -- se reemplaza por este chequeo inline, con los
            // nombres reales. Mismo criterio simple de lectura-luego-escritura que
            // ya usan los webhooks de pago para acreditar (stripeWebhook.js/
            // mercadopagoWebhook.js) -- no es atómico contra una carga concurrente
            // de créditos, pero sí lo es contra dos campañas del mismo tenant
            // corriendo en simultáneo, que es el caso real a evitar acá.
            const { data: creditUser, error: creditErr } = await supabase
                .from('users')
                .select('campaign_credits_balance')
                .eq('id', tenantId)
                .single();
            if (creditErr) return res.status(500).json({ error: safeError(creditErr) });
            creditsBalance = creditUser?.campaign_credits_balance || 0;
            if (creditsBalance < recipients.length) {
                return res.status(402).json({
                    error: `Créditos insuficientes: esta campaña necesita ${recipients.length} y tenés ${creditsBalance}. Comprá más créditos para enviarla.`,
                    code: 'INSUFFICIENT_CAMPAIGN_CREDITS',
                    required: recipients.length,
                    balance: creditsBalance
                });
            }
        }

        // Verify bot belongs to this tenant (tenant isolation fix)
        const { data: session } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('instance_id', instanceId)
            .eq('tenant_id', tenantId)
            .single();
        if (!session) return res.status(403).json({ error: 'Bot no encontrado o no tenés permisos para usarlo.' });

        const config = await loadInstanceConfig(instanceId, tenantId);
        if (!config) return res.status(404).json({ error: 'Bot no encontrado' });

        const campaignId = `bc_${Date.now()}`;
        // CP2: se recuerda ACÁ, apenas existe el campaignId -- lo antes
        // posible, para achicar la ventana de carrera de un doble-submit
        // casi simultáneo (las dos requests podrían pasar el chequeo de
        // arriba si llegan a la vez; esto no lo elimina del todo -- es
        // un caché en memoria, best-effort -- pero sí cubre el caso real
        // de doble-click/reintento, que nunca es verdaderamente atómico).
        rememberCampaignSignature(tenantId, campaignSignature, campaignId);

        // Persist initial state to Supabase (survives restarts)
        await saveCampaignState(campaignId, {
            tenant_id: tenantId,
            instance_id: instanceId,
            total: recipients.length,
            sent: 0,
            failed: 0,
            status: 'running',
            message_template: message.substring(0, 500),
            created_at: new Date().toISOString()
        });

        // Descontar recién ahora que la campaña quedó persistida de verdad
        // -- si `saveCampaignState` hubiera fallado, no se cobra nada.
        // 10 dic 2026 (A18): las 3 ramas de abajo no chequeaban `error` --
        // para este punto el mensaje ya se va a mandar de verdad (costo
        // real incurrido), así que si el descuento de crédito falla en
        // silencio el tenant se queda la campaña gratis y nadie se entera
        // hasta que alguien note el descalce a mano. No se puede "revertir"
        // la campaña acá (ya quedó persistida a propósito), así que se
        // avisa fuerte para reconciliar.
        if (req.tenant.closerMode) {
            if (closerUsingPaidPass) {
                const { data: bsNow } = await supabase.from('business_settings').select('closer_paid_campaign_credits').eq('tenant_id', tenantId).maybeSingle();
                const { error: creditErr } = await supabase.from('business_settings').upsert(
                    { tenant_id: tenantId, closer_paid_campaign_credits: Math.max(0, (bsNow?.closer_paid_campaign_credits || 0) - 1) },
                    { onConflict: 'tenant_id' }
                );
                if (creditErr) {
                    await raise_platform_alert('campaign_credit_deduction_failed', `No se pudo descontar 1 crédito pago de campaña -- campaña ${campaignId} ya se está mandando gratis`, tenantId, { campaignId, error: creditErr.message });
                }
            } else {
                // Primera campaña gratis consumida -- marca el gate para
                // que la próxima ya caiga al pase pago/afiliado. Se sigue
                // incrementando closer_free_leads_used solo como dato
                // histórico/analítico (ya no decide nada).
                const { data: bsNow } = await supabase.from('business_settings').select('closer_free_leads_used').eq('tenant_id', tenantId).maybeSingle();
                const { error: freeErr } = await supabase.from('business_settings').upsert(
                    {
                        tenant_id: tenantId,
                        closer_free_campaign_used: true,
                        closer_free_leads_used: (bsNow?.closer_free_leads_used || 0) + recipients.length
                    },
                    { onConflict: 'tenant_id' }
                );
                if (freeErr) {
                    await raise_platform_alert('campaign_free_gate_update_failed', `No se pudo marcar el gate de campaña gratis consumida -- tenant podría volver a usar la gratis`, tenantId, { campaignId, error: freeErr.message });
                }
            }
        } else {
            const { error: balanceErr } = await supabase
                .from('users')
                .update({ campaign_credits_balance: creditsBalance - recipients.length })
                .eq('id', tenantId);
            if (balanceErr) {
                await raise_platform_alert('campaign_credit_deduction_failed', `No se pudo descontar ${recipients.length} créditos del balance -- campaña ${campaignId} ya se está mandando gratis`, tenantId, { campaignId, error: balanceErr.message });
            }
        }

        // Respond immediately
        res.json({
            success: true, campaignId, message: 'Campaña iniciada',
            ...(duplicatesDropped > 0 ? { duplicatesDropped } : {})
        });

        // Queue all campaign messages via Bull -- cada destinatario recibe una
        // variante en round-robin (variants[i % variants.length]) en vez de
        // siempre el mismo texto exacto, para no disparar la detección de
        // contenido idéntico repetido de WhatsApp.
        (async () => {
            for (let i = 0; i < recipients.length; i++) {
                const recipient = recipients[i];
                const variantMessage = resolvedVariants[i % resolvedVariants.length];
                await campaignQueueService.enqueueCampaignMessage(
                    tenantId,
                    campaignId,
                    instanceId,
                    recipient,
                    variantMessage,
                    mediaUrl || null,
                    mediaType || null,
                    isTemplate || false
                );
            }
            console.log(`📡 [Campaign] Campaign ${campaignId} successfully enqueued in Bull (${recipients.length} messages, ${resolvedVariants.length} variante(s)).`);
        })().catch(err => {
            console.error(`❌ [Campaign] Error enqueuing campaign ${campaignId}:`, err.message);
        });

    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// --- GET /api/saas/broadcast/status/:id ---
router.get('/broadcast/status/:id', async (req, res) => {
    const tenantId = req.tenant.id;
    const campaignId = req.params.id;

    try {
        const { data, error } = await supabase
            .from('campaigns')
            .select('*')
            .eq('id', campaignId)
            .eq('tenant_id', tenantId)
            .single();

        if (error || !data) return res.status(404).json({ error: 'Campaña no encontrada' });

        res.json({
            id: data.id,
            tenantId: data.tenant_id,
            instanceId: data.instance_id,
            total: data.total,
            sent: data.sent || 0,
            failed: data.failed || 0,
            status: data.status,
            progress: data.total > 0 ? Math.round(((data.sent || 0) + (data.failed || 0)) / data.total * 100) : 0,
            created_at: data.created_at
        });
    } catch (e) {
        res.status(404).json({ error: 'Campaña no encontrada' });
    }
});

// --- POST /api/saas/leads/bulk (Import External Base) ---
router.post('/leads/bulk', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { leads, instanceId } = req.body;

        if (!Array.isArray(leads) || leads.length === 0) {
            return res.status(400).json({ error: 'Formato de leads inválido' });
        }

        if (!instanceId) {
            return res.status(400).json({ error: 'Elegí un bot de origen antes de importar (leads.instance_id no admite nulos).' });
        }

        // instance_id es NOT NULL en `leads` -- verificar pertenencia antes de escribir nada.
        const { data: ownedSession, error: checkErr } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('instance_id', instanceId)
            .eq('tenant_id', tenantId)
            .maybeSingle();

        if (checkErr || !ownedSession) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        // Sanitizar y preparar para inserción. La restricción UNIQUE real de `leads`
        // es (tenant_id, remote_jid) -- no (tenant_id, phone), que nunca existió --
        // así que el onConflict tiene que apuntar a remote_jid, derivado del teléfono.
        const toInsert = leads.map(l => {
            const phone = String(l.phone).replace(/\D/g, '');
            return {
                tenant_id: tenantId,
                phone,
                remote_jid: `${phone}@s.whatsapp.net`,
                name: l.name || 'Importado',
                temperature: l.temperature || 'COLD',
                tags: l.tags || ['Importado_Externo'],
                instance_id: instanceId,
                created_at: new Date().toISOString()
            };
        }).filter(l => l.phone.length >= 8);

        const { data, error } = await supabase
            .from('leads')
            .upsert(toInsert, { onConflict: 'tenant_id,remote_jid' });

        if (error) throw error;

        res.json({ success: true, count: toInsert.length });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// --- DELETE /api/saas/leads/bulk (Borrar leads ya contactados, para cargar otro listado) ---
// 28 octubre 2026, pedido del dueño: Campañas de Growth no tenía forma de
// sacar leads de la base una vez contactados -- se iban acumulando con los
// de la próxima lista importada. Reusa el mismo patrón de aislamiento por
// tenant que el resto del archivo (siempre .eq('tenant_id', tenantId),
// nunca confiar en el id solo).
router.delete('/leads/bulk', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { ids } = req.body || {};

        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'ids es requerido (array de leads a borrar)' });
        }

        const { error, count } = await supabase
            .from('leads')
            .delete({ count: 'exact' })
            .eq('tenant_id', tenantId)
            .in('id', ids);

        if (error) throw error;

        res.json({ success: true, count: count ?? ids.length });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

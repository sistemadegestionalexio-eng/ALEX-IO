// Campaign/broadcast routes (preflight validation, mass send, status
// polling), extracted from whatsappSaas.js (refactor: task #35, no
// behavior change — pure cut/paste/rewire). Mounted under /api/saas by
// whatsappSaas.js's composed router, same relative paths as before.
//
// FIX (23 julio 2026): /broadcast/preflight's media-URL checks call
// axios.head()/axios.get() but this file (like the original code in
// whatsappSaas.js) never required axios — the ReferenceError was
// swallowed by the surrounding try/catch, so any campaign with a
// mediaUrl set had always been rejected by preflight since this code was
// written. Added the missing require.
const express = require('express');
const router = express.Router();
const fs = require('fs');
const axios = require('axios');

const { supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const { activeSessions, clientConfigs } = require('../../services/whatsapp/whatsappRuntimeState');
// campaignQueueService se requiere DENTRO de cada handler (no acá arriba)
// a propósito: este archivo se carga como parte de la cadena de requires
// de whatsappSaas.js (whatsappSaas.js -> campaignRoutes.js), y
// campaignQueueService.js a su vez requiere whatsappSaas.js (para
// whatsappSockets) -- requerirlo acá arriba crearía un require circular
// real (whatsappSaas -> campaignRoutes -> campaignQueueService ->
// whatsappSaas, mid-carga) que devolvería un módulo a medio cargar.
// Mismo patrón ya usado en este proyecto para el mismo problema
// (adminRoutes.js:639, leadsAndBroadcast.js:416) -- requerir dentro del
// handler, cuando toda la app ya terminó de arrancar.

const sessionsDir = './sessions';
const sessionsTable = process.env.WHATSAPP_SESSIONS_TABLE || 'whatsapp_sessions';
const usageTable = 'tenant_usage_metrics';

// --- BROADCAST PREFLIGHT (VALIDACIÓN DE CAMPAÑA) ---
router.post('/broadcast/preflight', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });

        const { instanceId, mediaUrl, mediaType } = req.body;
        if (!instanceId) return res.status(400).json({ error: 'instanceId es requerido' });

        // 1. Validar instancia y configuración
        let config = clientConfigs.get(instanceId);
        if (!config) {
            const configPath = `${sessionsDir}/${instanceId}/config.json`;
            if (fs.existsSync(configPath)) {
                config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
            } else {
                return res.status(404).json({ valid: false, error: 'Bot no encontrado o no configurado.' });
            }
        }

        // 2. Validar estado conectivo / permisos
        // FIX (28 octubre 2026): chequeaba `global.whatsappSessions`, una
        // variable global que nunca se setea en ningún otro lugar del código
        // -- el mapa real de sesiones vivas es `activeSessions` (ya importado
        // arriba, poblado en whatsappSaas.js al conectar). El preflight daba
        // "Conector Baileys desconectado" SIEMPRE, incluso con la línea
        // conectada y online (confirmado: el dueño vio el QR en verde/ONLINE
        // en "Conectar Canales" mientras el preflight de la campaña decía
        // desconectado para la misma instancia).
        if (config.provider === 'baileys') {
            const sock = activeSessions.get(instanceId);
            if (!sock) return res.status(400).json({ valid: false, error: 'Conector Baileys desconectado.' });
        } else if (config.provider === 'meta') {
            if (!config.metaAccessToken || !config.metaPhoneNumberId) {
                return res.status(400).json({ valid: false, error: 'Faltan credenciales de Meta Cloud API.' });
            }
        } else if (config.provider === '360dialog') {
            if (!config.dialogApiKey) {
                return res.status(400).json({ valid: false, error: 'Faltan credenciales de 360dialog.' });
            }
        }

        // 3. Validar tipo de media
        if (mediaUrl) {
            const validTypes = ['image', 'video', 'audio', 'document'];
            if (!validTypes.includes(mediaType)) {
                return res.status(400).json({ valid: false, error: `mediaType inválido. Usa: ${validTypes.join(', ')}` });
            }

            // 4. Validar accesibilidad URL
            try {
                const { URL: NodeURL } = require('url');
                const dns = require('dns').promises;

                async function validateMediaUrl(urlStr) {
                    let u;
                    try { u = new NodeURL(urlStr); }
                    catch { throw new Error('URL de media inválida'); }
                    if (!['http:', 'https:'].includes(u.protocol))
                        throw new Error('Protocol no permitido');
                    const privateRanges =
                        /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|127\.|169\.254\.)/;
                    try {
                        const ips = await dns.resolve4(u.hostname);
                        if (ips.some(ip => privateRanges.test(ip)))
                            throw new Error('IP privada no permitida');
                    } catch (e) { if (e.message.includes('permitida')) throw e; }
                }

                await validateMediaUrl(mediaUrl);
                const headRes = await axios.head(mediaUrl, { timeout: 5000 });
                if (headRes.status >= 400) {
                    return res.status(400).json({ valid: false, error: `La URL multimedia retornó HTTP ${headRes.status}` });
                }
            } catch (mediaErr) {
                // Si head falla por CORS u otro, intentar full GET ligero
                try {
                    await axios.get(mediaUrl, { method: 'GET', responseType: 'stream', timeout: 5000 });
                } catch (getErr) {
                    return res.status(400).json({ valid: false, error: 'No se puede acceder a la URL multimedia provista o está bloqueada.' });
                }
            }
        }

        return res.json({ valid: true, message: 'La configuración de la campaña es estable y pasable.' });
    } catch (err) {
        console.error('❌ Error en Broadcast Preflight:', err.message);
        return res.status(500).json({ valid: false, error: 'Error interno validando la campaña.' });
    }
});
// --- CONFIG DE DELAY ANTI-BAN / WARM-UP DE LÍNEA FRÍA ---
// (1 sep 2026, pedido explícito del dueño: tiempos visibles y
// configurables, con un ramp escalonado para líneas de WhatsApp nuevas.)
router.get('/campaigns/delay-config', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });

        const campaignQueueService = require('../../services/campaignQueueService');
        const config = await campaignQueueService.getDelayConfig(tenantId);

        let warmupMessagesSent = null;
        const { instanceId } = req.query;
        if (instanceId && isSupabaseEnabled) {
            const { data } = await supabase
                .from(sessionsTable)
                .select('warmup_messages_sent')
                .eq('instance_id', instanceId)
                .eq('tenant_id', tenantId)
                .maybeSingle();
            warmupMessagesSent = data?.warmup_messages_sent ?? 0;
        }

        res.json({ success: true, config, warmupMessagesSent });
    } catch (err) {
        console.error('❌ Error leyendo delay-config:', err.message);
        res.status(500).json({ error: 'Error interno leyendo la configuración' });
    }
});

router.post('/campaigns/delay-config', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });
        if (!isSupabaseEnabled) return res.status(500).json({ error: 'Supabase no está configurado' });

        const { coldLineMode, steadyMinSeconds, steadyMaxSeconds, warmupStages } = req.body;

        const patch = {};
        if (typeof coldLineMode === 'boolean') patch.coldLineMode = coldLineMode;
        if (Number.isFinite(steadyMinSeconds) && steadyMinSeconds > 0) patch.steadyMinSeconds = steadyMinSeconds;
        if (Number.isFinite(steadyMaxSeconds) && steadyMaxSeconds > 0) patch.steadyMaxSeconds = steadyMaxSeconds;
        if (patch.steadyMinSeconds && patch.steadyMaxSeconds && patch.steadyMinSeconds > patch.steadyMaxSeconds) {
            return res.status(400).json({ error: 'El mínimo no puede ser mayor que el máximo' });
        }
        if (Array.isArray(warmupStages)) {
            const validStages = warmupStages
                .filter(s => Number.isFinite(s?.untilMessageCount) && s.untilMessageCount > 0 && Number.isFinite(s?.delaySeconds) && s.delaySeconds > 0)
                .map(s => ({ untilMessageCount: s.untilMessageCount, delaySeconds: s.delaySeconds }));
            if (validStages.length > 0) patch.warmupStages = validStages;
        }

        // Read-merge-write sobre el JSONB existente -- mismo patrón que
        // followupDashboard.js's POST /settings (nunca reemplaza el objeto
        // entero, solo las claves que vinieron en este request).
        const { data: existing } = await supabase
            .from('business_settings')
            .select('campaign_delay_config')
            .eq('tenant_id', tenantId)
            .maybeSingle();

        const merged = { ...(existing?.campaign_delay_config || {}), ...patch };

        const { error } = await supabase
            .from('business_settings')
            .upsert({ tenant_id: tenantId, campaign_delay_config: merged }, { onConflict: 'tenant_id' });

        if (error) {
            console.error('❌ Error guardando delay-config:', error.message);
            return res.status(500).json({ error: 'No se pudo guardar la configuración' });
        }

        const campaignQueueService = require('../../services/campaignQueueService');
        res.json({ success: true, config: campaignQueueService.mergeDelayConfig(merged) });
    } catch (err) {
        console.error('❌ Error guardando delay-config:', err.message);
        res.status(500).json({ error: 'Error interno guardando la configuración' });
    }
});

// --- TOPE DIARIO DE DESTINATARIOS ÚNICOS (CANALES OFICIALES) ---
// (22 oct 2026, pedido explícito del dueño: tenerlo parametrizado ANTES
// de terminar de cargar credenciales reales de Meta/YCloud, para no
// quemar el número desde el primer día -- ver
// campaignQueueService.js's DEFAULT_OFFICIAL_CHANNEL_DAILY_CAP para el
// detalle real del límite de Meta que esto protege.)
router.get('/campaigns/official-channel-cap', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });

        const campaignQueueService = require('../../services/campaignQueueService');
        const cap = await campaignQueueService.getOfficialChannelDailyCap(tenantId);

        let uniqueRecipientsLast24h = null;
        const { instanceId } = req.query;
        if (instanceId && isSupabaseEnabled) {
            const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const { data } = await supabase
                .from('campaign_jobs')
                .select('user_phone')
                .eq('instance_id', instanceId)
                .eq('status', 'sent')
                .gte('sent_at', since);
            uniqueRecipientsLast24h = new Set((data || []).map(r => r.user_phone)).size;
        }

        res.json({ success: true, cap, uniqueRecipientsLast24h });
    } catch (err) {
        console.error('❌ Error leyendo official-channel-cap:', err.message);
        res.status(500).json({ error: 'Error interno leyendo la configuración' });
    }
});

router.post('/campaigns/official-channel-cap', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });
        if (!isSupabaseEnabled) return res.status(500).json({ error: 'Supabase no está configurado' });

        const { cap } = req.body;
        if (!Number.isFinite(cap) || cap <= 0) {
            return res.status(400).json({ error: 'cap debe ser un número mayor a 0' });
        }

        const { error } = await supabase
            .from('business_settings')
            .upsert({ tenant_id: tenantId, official_channel_daily_cap: Math.floor(cap) }, { onConflict: 'tenant_id' });

        if (error) {
            console.error('❌ Error guardando official-channel-cap:', error.message);
            return res.status(500).json({ error: 'No se pudo guardar la configuración' });
        }

        res.json({ success: true, cap: Math.floor(cap) });
    } catch (err) {
        console.error('❌ Error guardando official-channel-cap:', err.message);
        res.status(500).json({ error: 'Error interno guardando la configuración' });
    }
});

// --- BROADCAST JOBS (in-memory tracking) ---
const broadcastJobs = new Map(); // key: campaignId, value: { instanceId, tenantId, total, sent, failed, status, startedAt, finishedAt, errors[] }

// --- BROADCAST (MARKETING / CAMPAÑAS MASIVAS) ---
router.post('/broadcast', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        const tenantRole = req.tenant?.role;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });

        const { instanceId, phones, message, mediaUrl, mediaType } = req.body;
        if (!instanceId || !phones || !Array.isArray(phones) || !message) {
            return res.status(400).json({ error: 'instanceId, phones (array) y message son requeridos' });
        }

        // Runtime-first config (works for active instances on Render without local config.json)
        let config = clientConfigs.get(instanceId);

        // Fallback to DB metadata for persisted sessions
        if (!config && isSupabaseEnabled) {
            try {
                const { data: session } = await supabase
                    .from(sessionsTable)
                    .select('instance_id, tenant_id, provider, company_name, meta_api_url, meta_phone_number_id, meta_access_token, dialog_api_key')
                    .eq('instance_id', instanceId)
                    .eq('tenant_id', tenantId)
                    .single();

                if (session) {
                    config = {
                        instanceId: session.instance_id,
                        provider: session.provider || 'baileys',
                        companyName: session.company_name || 'Bot',
                        tenantId: session.tenant_id,
                        metaApiUrl: session.meta_api_url,
                        metaPhoneNumberId: session.meta_phone_number_id,
                        metaAccessToken: session.meta_access_token,
                        dialogApiKey: session.dialog_api_key
                    };
                }
            } catch (_) { }
        }

        if (!config) {
            const configPath = `${sessionsDir}/${instanceId}/config.json`;
            if (fs.existsSync(configPath)) {
                config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
            } else {
                return res.status(404).json({ error: 'Instancia no encontrada o inactiva' });
            }
        }

        if (!config.instanceId) config.instanceId = instanceId;

        // --- Validar ownership (tenant solo puede usar sus propios bots) ---
        if (tenantRole !== 'SUPERADMIN' && config.tenantId && config.tenantId !== tenantId) {
            return res.status(403).json({ error: 'No tenés permiso para enviar desde esta instancia.' });
        }

        // --- Validar cuota de mensajes del plan ---
        if (isSupabaseEnabled) {
            try {
                const { data: usage } = await supabase
                    .from(usageTable)
                    .select('messages_sent, plan_limit')
                    .eq('tenant_id', tenantId)
                    .single();

                if (usage && usage.plan_limit > 0) {
                    const remaining = usage.plan_limit - (usage.messages_sent || 0);
                    if (phones.length > remaining) {
                        return res.status(429).json({
                            error: `Cuota insuficiente. Disponibles: ${remaining} msgs, solicitados: ${phones.length}. Upgrade de plan requerido.`
                        });
                    }
                }
            } catch (_) { /* Usage table may not exist yet, skip quota check */ }
        }

        // --- Create campaign job for tracking ---
        const campaignId = `bc_${instanceId}_${Date.now()}`;
        const job = {
            campaignId,
            instanceId,
            tenantId,
            total: phones.length,
            sent: 0,
            failed: 0,
            status: 'running',
            startedAt: new Date().toISOString(),
            finishedAt: null,
            errors: []
        };
        broadcastJobs.set(campaignId, job);

        // Respond immediately with campaign ID for status tracking
        res.json({
            success: true,
            message: `Iniciando broadcast a ${phones.length} números en segundo plano.`,
            queued: phones.length,
            campaignId
        });

        // Background Processor
        (async () => {
            console.log(`📣 [BROADCAST] Iniciando campaña ${campaignId} para ${instanceId} a ${phones.length} destinatarios...`);
            const { getAdapter } = require('../../services/adapterFactory');

            for (let i = 0; i < phones.length; i++) {
                let rawPhone = String(phones[i]).replace(/\D/g, '');
                if (!rawPhone) { job.failed++; continue; }

                // For Baileys format
                let jid = rawPhone.includes('@s.whatsapp.net') ? rawPhone : `${rawPhone}@s.whatsapp.net`;

                try {
                    const adapter = getAdapter(config, activeSessions);

                    if (!adapter) throw new Error(`Proveedor ${config.provider} no soportado o no configurado.`);

                    await adapter.sendMessage(rawPhone, message, { mediaUrl, mediaType });

                    job.sent++;
                    console.log(`✅ [BROADCAST] ${campaignId} (${job.sent}/${job.total}) -> ${rawPhone}`);

                    // Log in Supabase messages for tracking (non-blocking)
                    //
                    // 18 nov 2026 (A18, tanda 2): doble swallow --
                    // `.then(()=>{})` descartaba {data,error} sin
                    // destructurar, y el `.catch(()=>{})` de atrás no lo
                    // cubre (Supabase resuelve {error}, no rechaza). El
                    // mensaje YA se mandó de verdad arriba (job.sent++ ya
                    // contado) -- esto es solo el registro para que
                    // aparezca en el historial de la conversación, no un
                    // estado que se pueda duplicar si falla. Se loguea,
                    // no se notifica (no hay riesgo de reenvío ni de
                    // plata, solo un hueco en el historial de chat).
                    if (isSupabaseEnabled) {
                        supabase.from('messages').insert({
                            instance_id: instanceId,
                            tenant_id: tenantId,
                            remote_jid: jid,
                            direction: 'OUTBOUND',
                            message_type: mediaUrl ? mediaType : 'text',
                            content: `[BROADCAST] ${mediaUrl ? `[Media: ${mediaType}] ` : ''}${message}`
                        }).then(({ error: logErr }) => {
                            if (logErr) {
                                console.error(`❌ [BROADCAST] No se pudo registrar el mensaje en el historial (${rawPhone}):`, {
                                    message: logErr.message, code: logErr.code, details: logErr.details, hint: logErr.hint
                                });
                            }
                        }).catch((e) => {
                            console.error(`❌ [BROADCAST] Insert en messages falló de forma inesperada (${rawPhone}):`, e.message);
                        });
                    }
                } catch (err) {
                    job.failed++;
                    job.errors.push({ phone: rawPhone, error: err.message, at: new Date().toISOString() });
                    console.warn(`⚠️ [BROADCAST] Error enviando a ${rawPhone}:`, err.message);
                }

                // Anti-ban randomized delay (35s-60s)
                if (i < phones.length - 1) {
                    const delayMs = 35000 + Math.floor(Math.random() * 25000);
                    await new Promise(resolve => setTimeout(resolve, delayMs));
                }
            }

            job.status = 'finished';
            job.finishedAt = new Date().toISOString();
            console.log(`📣 [BROADCAST FINISHED] ${campaignId}: ${job.sent} enviados, ${job.failed} fallidos.`);

            // Auto-cleanup old jobs after 2 hours
            setTimeout(() => broadcastJobs.delete(campaignId), 2 * 60 * 60 * 1000);
        })();

    } catch (err) {
        console.error('❌ Error iniciando Broadcast:', err.message);
        if (!res.headersSent) res.status(500).json({ error: 'Error interno en broadcast' });
    }
});

// --- BROADCAST STATUS (polling de progreso) ---
router.get('/broadcast/status/:campaignId', (req, res) => {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });

    const { campaignId } = req.params;
    const job = broadcastJobs.get(campaignId);

    if (!job) return res.status(404).json({ error: 'Campaña no encontrada o expirada.' });

    // Verificar ownership (solo el tenant dueño o SUPERADMIN)
    if (req.tenant?.role !== 'SUPERADMIN' && job.tenantId !== tenantId) {
        return res.status(403).json({ error: 'Sin acceso a esta campaña.' });
    }

    const progress = job.total > 0 ? Math.round(((job.sent + job.failed) / job.total) * 100) : 0;

    res.json({
        success: true,
        campaignId: job.campaignId,
        status: job.status,
        total: job.total,
        sent: job.sent,
        failed: job.failed,
        progress,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        errors: job.errors.slice(-10) // Last 10 errors max
    });
});

module.exports = router;

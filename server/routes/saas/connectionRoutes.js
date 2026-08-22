// Connection management routes (disconnect, config, conversation pause,
// health, status polling), extracted from whatsappSaas.js (refactor: task
// #35, no behavior change — pure cut/paste/rewire). Mounted under /api/saas
// by whatsappSaas.js's composed router, same relative paths as before.
//
// NOTE: POST /connect, POST /instance/:instanceId/restart and
// POST /action/:instanceId are NOT here — they call connectToWhatsApp/
// startBotInstance, which still live in whatsappSaas.js and aren't
// exported. They'll move here once the connection-engine extraction
// (later phase) makes those functions available to require() from
// outside — same situation as POST /superadmin/bot-action.
const express = require('express');
const router = express.Router();
const fs = require('fs');

const { supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const { encrypt } = require('../../utils/encryptionHelper');
const {
    activeSessions,
    clientConfigs,
    sessionStatus,
    reconnectAttempts,
} = require('../../services/whatsapp/whatsappRuntimeState');
const { forbidIfNotOwner } = require('../../services/whatsapp/ownershipGuard');
const {
    updateSessionStatus,
    clearSessionRuntime,
    safeDeletePersistentSession,
    purgeBotData,
    resolveSessionInfo,
} = require('../../services/whatsapp/sessionLifecycle');
const conversationStateService = require('../../services/conversationStateService');
const operationalState = require('../../services/operationalState');

const sessionsTable = process.env.WHATSAPP_SESSIONS_TABLE || 'whatsapp_sessions';

router.post('/disconnect', async (req, res) => {
    const { instanceId } = req.body || {};
    if (!instanceId) return res.status(400).json({ error: 'instanceId is required' });
    if (forbidIfNotOwner(req, res, instanceId)) return;

    if (!activeSessions.has(instanceId) && !clientConfigs.has(instanceId) && !sessionStatus.has(instanceId)) {
        return res.status(404).json({ error: 'Instance not found' });
    }

    // Ownership check
    const config = clientConfigs.get(instanceId) || sessionStatus.get(instanceId);
    if (config?.tenantId && req.tenant && req.tenant.role !== 'SUPERADMIN' && config.tenantId !== req.tenant.id) {
        return res.status(403).json({ error: 'No tienes permisos para desconectar este bot.' });
    }

    if (activeSessions.has(instanceId)) {
        try {
            activeSessions.get(instanceId).logout();
        } catch (_) { }
    }

    clearSessionRuntime(instanceId);
    clientConfigs.delete(instanceId);
    sessionStatus.delete(instanceId);
    await safeDeletePersistentSession(instanceId);
    await purgeBotData(instanceId);

    try { fs.rmSync(`./sessions/${instanceId}`, { recursive: true, force: true }); } catch (_) { }

    return res.json({ success: true });
});


router.post('/config/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    if (forbidIfNotOwner(req, res, instanceId)) return;

    const config = req.body;
    if (!config) return res.status(400).json({ error: 'Config is required' });

    const current = clientConfigs.get(instanceId);
    if (!current) return res.status(404).json({ error: 'Instance not found' });
    if (req.tenant && req.tenant.role !== 'SUPERADMIN' && current.tenantId !== req.tenant.id) {
        return res.status(403).json({ error: 'No tienes permisos para modificar este bot.' });
    }

    // Explicit extraction to avoid injection of unwanted fields, incorporating limiters
    const { maxWords, maxMessages, ...restBody } = req.body;
    const nextConfig = {
        ...current,
        ...restBody,
        maxWords: maxWords ?? current.maxWords ?? 50,
        maxMessages: maxMessages ?? current.maxMessages ?? 10
    };

    // Security: Encrypt sensitive fields for database storage
    const sensitiveFields = [
        'accessToken', 'metaAccessToken', 'verifyToken', 'phoneNumberId', 'wabaId',
        'manychatToken', 'tiktokAccessToken', 'discordToken',
        'redditClientId', 'redditClientSecret', 'redditUsername', 'redditPassword',
        'dialogApiKey', 'hubspotAccessToken', 'ghlApiKey', 'copperApiKey'
    ];

    const credsToEncrypt = {};
    sensitiveFields.forEach(field => {
        if (nextConfig[field]) {
            credsToEncrypt[field] = nextConfig[field];
        }
    });

    const credentials_encrypted = Object.keys(credsToEncrypt).length > 0
        ? encrypt(JSON.stringify(credsToEncrypt))
        : null;

    clientConfigs.set(instanceId, nextConfig);

    await updateSessionStatus(instanceId, 'configured', {
        companyName: nextConfig.companyName,
        provider: nextConfig.provider,
        credentials_encrypted,
        qr_code: null
    });

    return res.json({ success: true, instance_id: instanceId, config: nextConfig });
});

router.post('/instance/:instanceId/pause', async (req, res) => {
    const { instanceId } = req.params;
    const { remoteJid, paused } = req.body;
    if (!remoteJid) return res.status(400).json({ error: 'Falta remoteJid' });

    const tenantId = req.tenant?.id || 'global-tenant';

    try {
        if (paused) {
            await conversationStateService.pauseBot(tenantId, instanceId, remoteJid);
        } else {
            await conversationStateService.resumeBot(tenantId, instanceId, remoteJid);
        }
        res.json({ success: true, instanceId, remoteJid, paused });
    } catch (err) {
        console.error('Error toggling bot pause:', err);
        res.status(500).json({ error: 'Failed to update bot pause state' });
    }
});

router.get('/health', (req, res) => {
    const { getHealthSnapshot } = require('../../services/observability');
    res.json(getHealthSnapshot());
});

router.get('/status', async (req, res) => {
    const tenantId = req.tenant?.id;
    const isAdmin = req.tenant?.role === 'SUPERADMIN';

    let allSessions = Array.from(sessionStatus.entries()).map(([instanceId, info]) => ({
        instanceId,
        ...info,
        paused: operationalState.isPaused(instanceId),
        tenantId: clientConfigs.get(instanceId)?.tenantId || info?.tenantId || null,
        ownerEmail: clientConfigs.get(instanceId)?.ownerEmail || info?.ownerEmail || null,
        provider: info.provider || clientConfigs.get(instanceId)?.provider || 'baileys'
    }));

    // Fallback: if in-memory is empty, query Supabase for this tenant's sessions
    if (allSessions.length === 0 && isSupabaseEnabled) {
        try {
            const query = supabase.from(sessionsTable)
                .select('instance_id,status,qr_code,updated_at,company_name,tenant_id,owner_email')
                .order('updated_at', { ascending: false })
                .limit(50);

            if (!isAdmin && tenantId) {
                query.eq('tenant_id', tenantId);
            }

            const { data } = await query;
            allSessions = (data || []).map(row => ({
                instanceId: row.instance_id,
                status: row.status,
                paused: operationalState.isPaused(row.instance_id),
                qr_code: row.qr_code,
                updatedAt: row.updated_at,
                companyName: row.company_name,
                tenant_id: row.tenant_id,
                ownerEmail: row.owner_email,
                provider: 'baileys'
            }));
        } catch (e) {
            console.warn('⚠️ Supabase fallback for /status failed:', e.message);
        }
    }

    // Filter by tenant unless admin
    const sessions = isAdmin
        ? allSessions
        : allSessions.filter(s => s.tenantId === tenantId);

    res.json({
        active_sessions: sessions.length,
        reconnecting_sessions: Array.from(reconnectAttempts.entries()).filter(([, attempts]) => attempts > 0).length,
        sessions,
        uptime: process.uptime(),
        cache_stats: global.responseCache?.getStats()
    });
});

router.get('/status/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    const alternativeId = instanceId.startsWith('v5_') ? instanceId.slice(3) : 'v5_' + instanceId;

    let info = sessionStatus.get(instanceId) || sessionStatus.get(alternativeId);
    const tenantId = req.tenant?.id;

    // 1) Fast in-memory tenant fallback to avoid UUID(alex_) drift deadlocks.
    if (!info && tenantId) {
        for (const [sid, sinfo] of sessionStatus.entries()) {
            const cfg = clientConfigs.get(sid);
            const ownerTenant = cfg?.tenantId || sinfo?.tenantId || null;
            if (ownerTenant === tenantId && sinfo) {
                info = {
                    ...sinfo,
                    tenantId,
                    resolved_from_instance: sid
                };
                break;
            }
        }
    }

    if (!info && supabase) {
        try {
            let lookupId = instanceId;
            let { data, error } = await supabase
                .from('whatsapp_sessions')
                .select('instance_id,status,qr_code,tenant_id,updated_at,provider,external_mapping_key,credentials_encrypted')
                .eq('instance_id', lookupId)
                .maybeSingle();

            if (error) {
                console.warn(`⚠️ [STATUS] Supabase lookup failed for ${lookupId}:`, error.message);
            }

            // Try prefix toggle fallback
            if (!data && !error) {
                const altLookupId = alternativeId;
                const { data: altData, error: altError } = await supabase
                    .from('whatsapp_sessions')
                    .select('instance_id,status,qr_code,tenant_id,updated_at,provider,external_mapping_key,credentials_encrypted')
                    .eq('instance_id', altLookupId)
                    .maybeSingle();
                if (altData) {
                    data = altData;
                    lookupId = altLookupId;
                }
            }

            if (data) {
                info = {
                    status: data.status || 'DISCONNECTED',
                    qr_code: data.qr_code || null,
                    tenantId: data.tenant_id || null,
                    updated_at: data.updated_at || null,
                    provider: data.provider || 'baileys',
                    resolved_from_instance: lookupId,
                    // 21 agosto 2026: la pestaña "Cloud API" de WhatsAppConnect.jsx
                    // leía cloudStatus.configured/phoneNumberId de este mismo
                    // endpoint, pero nunca se devolvían -- siempre mostraba
                    // "Pendiente"/"No detectado" aunque el bot ya tuviera
                    // credenciales de Meta guardadas. external_mapping_key
                    // (= metaPhoneNumberId, guardado en claro por POST /connect,
                    // no es secreto) sirve para mostrarlo; credentials_encrypted
                    // nunca se devuelve tal cual, solo si existe (nunca el token).
                    configured: (data.provider === 'meta' || data.provider === 'whatsapp_cloud') && !!data.credentials_encrypted,
                    phoneNumberId: (data.provider === 'meta' || data.provider === 'whatsapp_cloud') ? (data.external_mapping_key || null) : null
                };
            } else if (tenantId) {
                // Compatibility bridge: if frontend asks for bot UUID while runtime session uses alex_<timestamp>,
                // return the most recent session for this tenant to avoid QR deadlock.
                const { data: tenantLatest, error: latestErr } = await supabase
                    .from('whatsapp_sessions')
                    .select('instance_id,status,qr_code,tenant_id,updated_at,provider,external_mapping_key,credentials_encrypted')
                    .eq('tenant_id', tenantId)
                    .order('updated_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (latestErr) {
                    console.warn(`⚠️ [STATUS] Tenant fallback failed for ${instanceId}:`, latestErr.message);
                }

                if (tenantLatest) {
                    info = {
                        status: tenantLatest.status || (tenantLatest.qr_code ? 'QR_READY' : 'DISCONNECTED'),
                        qr_code: tenantLatest.qr_code || null,
                        tenantId: tenantLatest.tenant_id || null,
                        updated_at: tenantLatest.updated_at || null,
                        provider: tenantLatest.provider || 'baileys',
                        resolved_from_instance: tenantLatest.instance_id,
                        configured: (tenantLatest.provider === 'meta' || tenantLatest.provider === 'whatsapp_cloud') && !!tenantLatest.credentials_encrypted,
                        phoneNumberId: (tenantLatest.provider === 'meta' || tenantLatest.provider === 'whatsapp_cloud') ? (tenantLatest.external_mapping_key || null) : null
                    };
                }
            }
        } catch (e) {
            console.warn(`⚠️ [STATUS] Supabase fallback exception for ${instanceId}:`, e.message);
        }
    }

    if (!info) return res.status(404).json({ error: 'Instance not found' });

    // Ownership check
    const config = clientConfigs.get(instanceId) || clientConfigs.get(alternativeId);
    const ownerTenantId = config?.tenantId || info?.tenantId;
    if (ownerTenantId && req.tenant && req.tenant.role !== 'SUPERADMIN' && ownerTenantId !== req.tenant.id) {
        return res.status(403).json({ error: 'No tienes permisos para ver el estado de este bot.' });
    }

    const resolvedId = info.resolved_from_instance || instanceId;

    res.json({
        instance_id: resolvedId,
        reconnect_attempts: reconnectAttempts.get(resolvedId) || reconnectAttempts.get(alternativeId) || 0,
        ...info,
        provider: info.provider || clientConfigs.get(resolvedId)?.provider || clientConfigs.get(alternativeId)?.provider || 'baileys'
    });
});

/**
 * Force Sync Endpoint: Manual trigger to refresh session from DB
 */
router.post('/status/:instanceId/sync', async (req, res) => {
    const { instanceId } = req.params;
    const info = await resolveSessionInfo(instanceId);

    // 18 julio 2026: esta ruta devolvía qr_code/owner_email/tenant_id de
    // CUALQUIER instanceId sin validar pertenencia -- a diferencia del
    // GET /status/:instanceId vecino (10 líneas arriba), que sí lo hace.
    // Mismo check acá.
    const ownerTenantId = info?.tenantId;
    if (ownerTenantId && req.tenant && req.tenant.role !== 'SUPERADMIN' && ownerTenantId !== req.tenant.id) {
        return res.status(403).json({ error: 'No tienes permisos para ver el estado de este bot.' });
    }

    if (info && info.source === 'supabase') {
        sessionStatus.set(instanceId, info);
        return res.json({ success: true, message: 'Estado sincronizado desde la base de datos.', info });
    }
    res.json({ success: true, message: 'La memoria ya está sincronizada o no hay datos en DB.', info });
});

module.exports = router;

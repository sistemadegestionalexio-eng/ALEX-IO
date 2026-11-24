// WhatsApp session lifecycle: status transitions, hydration on boot,
// teardown/cleanup, and session resolution — extracted from whatsappSaas.js
// (refactor: task #35, no behavior change — pure cut/paste/rewire).
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('../supabaseClient');
const {
    activeSessions,
    clientConfigs,
    sessionStatus,
    reconnectAttempts,
    connectionStates,
    whatsappSockets,
    getSocket,
} = require('./whatsappRuntimeState');

const sessionsTable = process.env.WHATSAPP_SESSIONS_TABLE || 'whatsapp_sessions';

const updateSessionStatus = async (instanceId, status, extra = {}) => {
    // 18 julio 2026: bug critico encontrado en vivo -- `credentials_encrypted`
    // SIEMPRE se incluia en el upsert de abajo con `?? null`, asi que
    // cualquiera de los 13 call sites de esta funcion (todos simples
    // transiciones de estado: connecting/qr_ready/online/disconnected/
    // fatal_error/etc., NINGUNO pasa las credenciales actuales a proposito)
    // borraba en silencio el token de HubSpot/GHL guardado para ese bot.
    // Confirmado real contra produccion: un tenant guardaba su token de
    // HubSpot, funcionaba, y desaparecia solo en la proxima reconexion o
    // reinicio del backend. Ahora solo se toca esta columna si el caller
    // la pasa EXPLICITAMENTE (ningun caller real lo hace hoy -- las
    // credenciales se siguen actualizando solo desde PUT /bots/:id).
    const payload = {
        instance_id: instanceId,
        status,
        qr_code: extra.qr_code ?? null,
        company_name: extra.companyName ?? null,
        provider: extra.provider ?? null,
        external_mapping_key: extra.external_mapping_key ?? null,
        updated_at: new Date().toISOString()
    };
    if (extra.credentials_encrypted !== undefined) {
        payload.credentials_encrypted = extra.credentials_encrypted;
    }


    // 18 nov 2026 (BB2): extra.error llegaba de varios call sites (fatal,
    // logout, y ahora 'conflict') pero se tiraba en silencio acá -- nunca
    // se guardaba en memoria ni se emitía, así que ningún mensaje
    // explícito llegaba al panel sin importar qué le pasara el caller.
    const errorMessage = extra.error ?? null;

    sessionStatus.set(instanceId, {
        status,
        qr_code: payload.qr_code,
        updatedAt: payload.updated_at,
        companyName: payload.company_name,
        provider: payload.provider,
        credentials_encrypted: payload.credentials_encrypted,
        error: errorMessage,
        tenantId: clientConfigs.get(instanceId)?.tenantId || extra.tenantId || null,
        ownerEmail: clientConfigs.get(instanceId)?.ownerEmail || null
    });

    const ioInstance = getSocket();
    if (ioInstance) {
        // SECURITY FIX: Emit to tenant room only — prevents cross-tenant QR/status leakage
        const tenantId = clientConfigs.get(instanceId)?.tenantId || extra.tenantId;
        if (tenantId) {
            ioInstance.to('tenant:' + tenantId).emit('wa_status', { instanceId, status, companyName: payload.company_name, error: errorMessage });
            ioInstance.to('superadmin').emit('wa_status', { instanceId, status, companyName: payload.company_name, error: errorMessage });
            if (payload.qr_code) {
                ioInstance.to('tenant:' + tenantId).emit('wa_qr', { instanceId, qr: payload.qr_code });
                // SECURITY FIX: Do not emit full QR to superadmin, only metadata
                ioInstance.to('superadmin').emit('wa_qr', { instanceId, tenantId, status: 'qr_ready' });
            }
        }
    }

    if (!isSupabaseEnabled) return;

    // Phase 3: Add explicit tenant info to sessions if available in memory
    const memoryConfig = clientConfigs.get(instanceId);
    if (memoryConfig && memoryConfig.tenantId) {
        payload.tenant_id = memoryConfig.tenantId;
        payload.owner_email = memoryConfig.ownerEmail || null;
    }

    const { provider, ...dbPayload } = payload;
    try {
        const finalPayload = {
            ...dbPayload,
            session_id: dbPayload.session_id || instanceId,
            key_type: dbPayload.key_type || 'status',
            key_id: dbPayload.key_id || 'status_state',
            value: dbPayload.value || 'status_active'
        };
        const { error } = await supabase
            .from(sessionsTable)
            .upsert(finalPayload, { onConflict: 'instance_id' });

        if (error) {
            console.warn(`⚠️ Supabase session sync failed for ${instanceId} (schema issue?):`, error.message);
        }
    } catch (err) {
        console.error(`❌ Unexpected crash during Supabase sync for ${instanceId}:`, err.message);
    }
};

const hydrateSessionStatus = async () => {
    try {
        if (!isSupabaseEnabled) {
            console.log('ℹ️ Supabase session persistence disabled (missing credentials).');
            return;
        }

        const { data, error } = await supabase
            .from(sessionsTable)
            .select('instance_id,status,qr_code,updated_at,company_name,tenant_id,owner_email')
            .order('updated_at', { ascending: false })
            .limit(200);

        if (error) {
            console.warn('⚠️ Could not hydrate session status from Supabase (schema mismatch?):', error.message);
            return;
        }

        for (const row of data || []) {
            sessionStatus.set(row.instance_id, {
                status: row.status,
                qr_code: row.qr_code,
                updatedAt: row.updated_at,
                companyName: row.company_name,
                provider: null,
                tenantId: row.tenant_id,
                ownerEmail: row.owner_email
            });

            // Also hydrate clientConfigs so tenant filtering works in /status
            if (row.tenant_id) {
                clientConfigs.set(row.instance_id, {
                    ...(clientConfigs.get(row.instance_id) || {}),
                    tenantId: row.tenant_id,
                    ownerEmail: row.owner_email,
                    companyName: row.company_name,
                    provider: 'baileys'
                });
            }
        }

        console.log(`✅ Session status hydrated from Supabase (${(data || []).length} records).`);
    } catch (err) {
        console.warn('⚠️ Unexpected error hydrating session status:', err.message);
    }
};

const clearSessionRuntime = (instanceId) => {
    activeSessions.delete(instanceId);
    reconnectAttempts.delete(instanceId);
};

const safeDeletePersistentSession = async (instanceId) => {
    if (!isSupabaseEnabled) return;

    const db = supabaseAdmin || supabase;
    const { error } = await db.from(sessionsTable).delete().eq('instance_id', instanceId);
    if (error) console.warn(`⚠️ Failed deleting ${instanceId} from Supabase:`, error.message);
};

const purgeBotData = async (instanceId) => {
    if (!isSupabaseEnabled) return;

    const db = supabaseAdmin || supabase;
    // 31 jul 2026 (auditoría STRIDE, Repudiation): `bot_events` se sacó de
    // esta lista a propósito. Antes, el propio evento "Bot ELIMINADO por
    // SuperAdmin" (logBotEvent, insertado justo antes de llamar a esta
    // función) quedaba borrado por esta misma limpieza -- el registro que
    // probaría quién borró el bot y cuándo se autodestruía junto con el
    // resto. Un `bot_events` huérfano (instance_id que ya no tiene fila en
    // `bots`) es exactamente el rastro de auditoría que hace falta, mismo
    // criterio que `whatsapp_sessions_audit` (sección 87) preservando la
    // fila borrada.
    const cleanupTargets = [
        { table: 'document_chunks', column: 'instance_id' },
        { table: 'messages', column: 'instance_id' },
        { table: 'bot_ai_usage', column: 'instance_id' }
    ];

    for (const target of cleanupTargets) {
        try {
            const { error } = await db.from(target.table).delete().eq(target.column, instanceId);
            if (error) {
                console.warn(`⚠️ Failed deleting ${instanceId} from ${target.table}:`, error.message);
            }
        } catch (error) {
            console.warn(`⚠️ Unexpected cleanup error in ${target.table} for ${instanceId}:`, error.message);
        }
    }
};

const stopAndCleanupInstance = async (instanceId) => {
    console.log(`🧹 [CLEANUP] Deteniendo y depurando instancia obsoleta/duplicada: ${instanceId}`);

    // 1. Desconectar adaptador activo
    if (activeSessions.has(instanceId)) {
        try {
            activeSessions.get(instanceId).logout();
        } catch (_) { }
    }

    // 2. Cerrar socket de Baileys
    const sock = whatsappSockets.get(instanceId);
    if (sock) {
        try { sock.logout(); } catch (_) { }
        try { sock.end(); } catch (_) { }
        whatsappSockets.delete(instanceId);
    }

    // 3. Limpiar estados en memoria
    clearSessionRuntime(instanceId);
    clientConfigs.delete(instanceId);
    sessionStatus.delete(instanceId);
    connectionStates.delete(instanceId);

    // 4. Borrar de la base de datos Supabase
    await safeDeletePersistentSession(instanceId);
    await purgeBotData(instanceId);

    // 5. Borrar credenciales físicas en disco
    try {
        const fs = require('fs');
        fs.rmSync(`./sessions/${instanceId}`, { recursive: true, force: true });
    } catch (_) { }
};

const resolveSessionInfo = async (instanceId) => {
    // 1. Check Memory
    let info = sessionStatus.get(instanceId);
    if (info && info.status === 'online') return { ...info, source: 'memory' };

    // 2. Check Supabase Fallback
    if (isSupabaseEnabled) {
        try {
            const { data, error } = await supabase
                .from(sessionsTable)
                .select('instance_id,status,qr_code,tenant_id,updated_at,provider,company_name,owner_email')
                .eq('instance_id', instanceId)
                .maybeSingle();

            if (data) {
                const resolved = {
                    status: data.status || 'DISCONNECTED',
                    qr_code: data.qr_code || null,
                    tenantId: data.tenant_id || null,
                    updated_at: data.updated_at || null,
                    provider: data.provider || 'baileys',
                    companyName: data.company_name || null,
                    ownerEmail: data.owner_email || null
                };

                // Optional: Self-healing. If DB says online but memory is empty,
                // we might want to trigger a background restoration if it's a critical bot.

                return { ...resolved, source: 'supabase' };
            }
        } catch (e) {
            console.warn(`⚠️ [RESOLVER] Supabase lookup failed for ${instanceId}:`, e.message);
        }
    }

    return info; // Return memory info (even if disconnected/null) as last resort
};

// Bootstrap: hydrate in-memory session status from Supabase at module load,
// same as it ran inline in whatsappSaas.js before this extraction.
hydrateSessionStatus().catch((error) => {
    console.warn('⚠️ Session hydration bootstrap error:', error.message);
});

module.exports = {
    updateSessionStatus,
    hydrateSessionStatus,
    clearSessionRuntime,
    stopAndCleanupInstance,
    safeDeletePersistentSession,
    purgeBotData,
    resolveSessionInfo,
};

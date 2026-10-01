/**
 * server/services/whatsapp/workerOwnership.js
 *
 * Verificación real de "¿este proceso es responsable de sostener la
 * sesión de WhatsApp de este tenant?" -- ver plan en
 * elegant-pondering-babbage.md. Cierra el bug real ya documentado
 * (CLAUDE.md sección 99): `restoreSessions()`/`connectToWhatsApp()`
 * nunca consultaban `users.worker_id` (ya existe, asignable vía
 * `POST /api/superadmin/move-tenant`, también ya existente) -- cualquier
 * proceso "primary" restauraba TODAS las sesiones de TODOS los tenants,
 * sin importar a qué worker estaban asignadas, y 2 workers reales de
 * Render se peleaban la misma sesión de Baileys (expulsiones 440 en
 * ráfagas).
 *
 * Diseño 100% retrocompatible a propósito -- 3 casos, en orden:
 * 1. `WORKER_ID` no seteado en este proceso (estado real de ambos
 *    Render hoy) -> SIEMPRE responsable (fail-open). El día que se
 *    despliegue este código, nada cambia hasta que el dueño setee
 *    `WORKER_ID` a mano en Render -- cero riesgo de romper producción
 *    por un deploy.
 * 2. `users.worker_id` del tenant coincide con `process.env.WORKER_ID`
 *    -> responsable (asignación explícita a ESTE worker).
 * 3. `users.worker_id` es NULL (caso de hoy para prácticamente todos
 *    los tenants reales -- la asignación nunca se usó funcionalmente)
 *    -> responsable solo si este proceso es el "worker por defecto"
 *    (`WORKER_ID === DEFAULT_WORKER_ID`, default `'worker-01'`) --
 *    preserva el comportamiento actual para cualquier tenant sin
 *    asignación explícita.
 */
const { supabase, supabaseAdmin } = require('../supabaseClient');

const db = () => supabaseAdmin || supabase;

// Cache corta en memoria -- esto no necesita ser en tiempo real (una
// reasignación de worker tarda, como mucho, el TTL del cache en
// propagarse), y evita una query de Supabase por cada sesión en un
// restoreSessions() con decenas de bots.
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map(); // tenantId -> { workerId, expiresAt }

function getDefaultWorkerId() {
    return process.env.DEFAULT_WORKER_ID || 'worker-01';
}

async function getTenantWorkerId(tenantId) {
    const cached = cache.get(tenantId);
    if (cached && cached.expiresAt > Date.now()) return cached.workerId;

    const { data, error } = await db().from('users').select('worker_id').eq('id', tenantId).maybeSingle();
    const workerId = error ? null : (data?.worker_id || null);
    cache.set(tenantId, { workerId, expiresAt: Date.now() + CACHE_TTL_MS });
    return workerId;
}

/**
 * @param {string} tenantId
 * @returns {Promise<boolean>}
 */
async function isResponsibleForTenant(tenantId) {
    const myWorkerId = process.env.WORKER_ID;
    if (!myWorkerId) return true; // caso 1 -- fail-open, ver comentario de arriba

    try {
        const tenantWorkerId = await getTenantWorkerId(tenantId);
        if (tenantWorkerId) return tenantWorkerId === myWorkerId; // caso 2
        return myWorkerId === getDefaultWorkerId(); // caso 3
    } catch (err) {
        console.warn(`[WorkerOwnership] No se pudo resolver el worker del tenant ${tenantId}, se asume responsable (fail-open):`, err.message);
        return true;
    }
}

function clearCache() {
    cache.clear();
}

module.exports = { isResponsibleForTenant, clearCache, getDefaultWorkerId };

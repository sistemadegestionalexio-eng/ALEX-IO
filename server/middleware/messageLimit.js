/**
 * server/middleware/messageLimit.js
 * 
 * Checks monthly message limits before letting a message through to the AI.
 * Uses an in-memory cache (60s TTL) to avoid hammering Supabase on every message.
 * Calls the Supabase RPC `increment_messages_used` for atomic counter updates.
 */

'use strict';

const { createClient } = require('@supabase/supabase-js');

// ── Supabase client (service role for bypassing RLS) ──────────────────────────
const supabaseUrl  = process.env.SUPABASE_URL;
const supabaseKey  = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const supabase     = (supabaseUrl && supabaseKey)
    ? createClient(supabaseUrl, supabaseKey)
    : null;

// ── Plan config ─────────────────────────────────────────────────────────────
// NO es la fuente de verdad real -- nunca se lee en este archivo. El
// límite que de verdad se aplica es `users.monthly_message_limit`,
// asignado por el trigger `handle_new_user()` en Supabase (ver
// server/sql/17_FIX_NEW_USER_FREE_DEFAULTS.sql: FREE = 200, resto = 1000
// al registrarse) y leído por la RPC `increment_messages_used`. Se deja
// este mapa solo como referencia de diseño, no lo toques pensando que
// cambia el límite real de nadie.
const PLAN_CONFIG = {
    free:       { limit: 200    },
    starter:    { limit: 5000   },
    pro:        { limit: 25000  },
    enterprise: { limit: 100000 },
};

// ── In-memory cache: tenantId → { limit, used, expiresAt } ───────────────────
const _cache   = new Map();
const CACHE_TTL_MS = 60_000; // 60 seconds

// ── Upgrade messages per language ─────────────────────────────────────────────
// Redacción genérica a propósito ("de tu plan", no "mensual"): para
// planes pagos es un cupo que se resetea cada mes, pero para FREE es un
// tope único de 200 mensajes que nunca se resetea (ver
// cron-billing.js/runMonthlyResetJob) -- "mensual" sería incorrecto ahí.
const UPGRADE_MESSAGES = {
    es: '⚠️ Has alcanzado el límite de mensajes de tu plan actual. Para continuar, actualizá tu plan en alexio.online 🚀',
    en: '⚠️ You have reached the message limit of your current plan. To continue, upgrade your plan at alexio.online 🚀',
    pt: '⚠️ Você atingiu o limite de mensagens do seu plano atual. Para continuar, atualize seu plano em alexio.online 🚀',
    fr: '⚠️ Vous avez atteint la limite de messages de votre forfait actuel. Pour continuer, mettez à niveau votre plan sur alexio.online 🚀',
    de: '⚠️ Sie haben das Nachrichtenlimit Ihres aktuellen Plans erreicht. Um fortzufahren, upgraden Sie Ihren Plan auf alexio.online 🚀',
};

/**
 * Returns the cached entry for a tenant if still valid, otherwise null.
 */
function _getCache(tenantId) {
    const entry = _cache.get(tenantId);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        _cache.delete(tenantId);
        return null;
    }
    return entry;
}

/**
 * Stores tenant limit/used info in the in-memory cache.
 */
function _setCache(tenantId, limit, used) {
    _cache.set(tenantId, {
        limit,
        used,
        expiresAt: Date.now() + CACHE_TTL_MS,
    });
}

/**
 * Evicts a tenant from cache — call this after a plan upgrade/webhook.
 */
function evictCache(tenantId) {
    _cache.delete(tenantId);
}

/**
 * Main exported function.
 *
 * @param {string}  tenantId   - The tenant UUID
 * @param {string}  [channel]  - 'whatsapp'|'meta'|'email'|etc. (for logging)
 * @param {string}  [lang]     - ISO language code for upgrade message ('es' default)
 * @returns {Promise<{ allowed: boolean, used: number, limit: number, message?: string }>}
 */
async function checkMessageLimit(tenantId, channel = 'whatsapp', lang = 'es') {
    // If Supabase is not configured, allow all traffic (dev fallback)
    if (!supabase || !tenantId) {
        return { allowed: true, used: 0, limit: 999999 };
    }

    try {
        // ── 1. Check in-memory cache ──────────────────────────────────────────
        const cached = _getCache(tenantId);
        if (cached && cached.used >= cached.limit) {
            // Already known to be over limit — skip DB call
            const message = UPGRADE_MESSAGES[lang] || UPGRADE_MESSAGES['es'];
            return { allowed: false, used: cached.used, limit: cached.limit, message };
        }

        // ── 2. Call Supabase RPC for atomic increment ─────────────────────────
        const { data, error } = await supabase.rpc('increment_messages_used', {
            p_tenant_id: tenantId,
        });

        if (error) {
            // If the RPC doesn't exist yet (pre-migration), fall back to allowing
            console.warn(`[messageLimit] RPC error for tenant ${tenantId} on ${channel}:`, error.message);
            return { allowed: true, used: 0, limit: 99999 };
        }

        // RPC returns an array with one row: { used, limit_val, allowed }
        const row = Array.isArray(data) ? data[0] : data;
        if (!row) {
            // Tenant not found in users table — allow but warn
            console.warn(`[messageLimit] Tenant ${tenantId} not found in users table`);
            return { allowed: true, used: 0, limit: 99999 };
        }

        // CRITICAL FIX: Guard against null/null when columns are uninitialized in DB.
        // NULL used/limit means the tenant was created before billing columns existed.
        // Treat as unlimited rather than blocking all messages.
        const used  = row.used  ?? 0;
        const limit = row.limit_val ?? 99999;
        const allowed = row.allowed ?? true;

        if (used === null || limit === null) {
            console.warn(`[messageLimit] ⚠️ NULL values detected for tenant ${tenantId}. Allowing (uninitialized billing). Run billing-setup.sql to fix.`);
            return { allowed: true, used: 0, limit: 99999 };
        }

        // ── 3. Update cache ───────────────────────────────────────────────────
        _setCache(tenantId, limit, used);

        if (!allowed) {
            const message = UPGRADE_MESSAGES[lang] || UPGRADE_MESSAGES['es'];
            console.log(`[messageLimit] 🚫 Tenant ${tenantId} over limit (${used}/${limit}) on ${channel}`);
            return { allowed: false, used, limit, message };
        }

        // ── 4. Usage threshold alerts (80% / 90%) ────────────────────────────
        const usagePercent = limit > 0 ? (used / limit) * 100 : 0;
        if (usagePercent >= 90 && !_alertSent(tenantId, 90)) {
            _markAlertSent(tenantId, 90);
            console.warn(`[messageLimit] 🔴 CRITICAL: Tenant ${tenantId} at ${usagePercent.toFixed(0)}% usage (${used}/${limit}) on ${channel}`);
            _emitUsageAlert(tenantId, usagePercent, used, limit, 'critical');
        } else if (usagePercent >= 80 && !_alertSent(tenantId, 80)) {
            _markAlertSent(tenantId, 80);
            console.warn(`[messageLimit] 🟡 WARNING: Tenant ${tenantId} at ${usagePercent.toFixed(0)}% usage (${used}/${limit}) on ${channel}`);
            _emitUsageAlert(tenantId, usagePercent, used, limit, 'warning');
        }

        return { allowed: true, used, limit };

    } catch (err) {
        // Fail open — never block messages due to billing errors
        console.error(`[messageLimit] Unexpected error for tenant ${tenantId}:`, err.message);
        return { allowed: true, used: 0, limit: 99999 };
    }
}

// ── Alert dedup tracking ──────────────────────────────────────────────────────
// Tracks which thresholds have already fired per tenant to avoid spamming.
// Key: `${tenantId}_${threshold}` → timestamp when alert was sent.
// Resets when cache is evicted (plan upgrade) or after 24h.
const _alertsSent = new Map();
const ALERT_DEDUP_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function _alertSent(tenantId, threshold) {
    const key = `${tenantId}_${threshold}`;
    const ts = _alertsSent.get(key);
    if (!ts) return false;
    if (Date.now() - ts > ALERT_DEDUP_TTL_MS) {
        _alertsSent.delete(key);
        return false;
    }
    return true;
}

function _markAlertSent(tenantId, threshold) {
    _alertsSent.set(`${tenantId}_${threshold}`, Date.now());
}

/**
 * Emits a usage alert. Can be extended to send emails, push notifications, etc.
 */
async function _emitUsageAlert(tenantId, usagePercent, used, limit, severity) {
    try {
        // Log to error tracker if available
        const { captureMessage } = require('../services/errorTracker');
        captureMessage(`Tenant ${tenantId} at ${usagePercent.toFixed(0)}% message usage (${used}/${limit})`, {
            tenantId,
            severity,
            source: 'messageLimit',
            channel: 'billing',
        });
    } catch (_) { /* errorTracker not loaded yet */ }

    try {
        // Also log to Supabase for dashboard visibility
        const { createClient } = require('@supabase/supabase-js');
        const url = process.env.SUPABASE_URL;
        const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
        if (url && key) {
            const sb = createClient(url, key);
            await sb.from('usage_alerts').insert({
                tenant_id:     tenantId,
                threshold:     Math.round(usagePercent),
                used,
                limit_val:     limit,
                severity,
                created_at:    new Date().toISOString(),
            });
        }
    } catch (_) { /* best effort — table may not exist yet */ }
}

module.exports = { checkMessageLimit, evictCache };

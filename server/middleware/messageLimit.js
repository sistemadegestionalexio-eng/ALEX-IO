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

// ── Plan config (mirrors PLAN_CONFIG used in billing routes) ──────────────────
const PLAN_CONFIG = {
    free:       { limit: 500    },
    starter:    { limit: 5000   },
    pro:        { limit: 25000  },
    enterprise: { limit: 100000 },
};

// ── In-memory cache: tenantId → { limit, used, expiresAt } ───────────────────
const _cache   = new Map();
const CACHE_TTL_MS = 60_000; // 60 seconds

// ── Upgrade messages per language ─────────────────────────────────────────────
const UPGRADE_MESSAGES = {
    es: '⚠️ Has alcanzado tu límite mensual de mensajes. Para continuar, actualizá tu plan en alexio.online 🚀',
    en: '⚠️ You have reached your monthly message limit. To continue, upgrade your plan at alexio.online 🚀',
    pt: '⚠️ Você atingiu seu limite mensal de mensagens. Para continuar, atualize seu plano em alexio.online 🚀',
    fr: '⚠️ Vous avez atteint votre limite mensuelle de messages. Pour continuer, mettez à niveau votre plan sur alexio.online 🚀',
    de: '⚠️ Sie haben Ihr monatliches Nachrichtenlimit erreicht. Um fortzufahren, upgraden Sie Ihren Plan auf alexio.online 🚀',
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

        const { used, limit_val: limit, allowed } = row;

        // ── 3. Update cache ───────────────────────────────────────────────────
        _setCache(tenantId, limit, used);

        if (!allowed) {
            const message = UPGRADE_MESSAGES[lang] || UPGRADE_MESSAGES['es'];
            console.log(`[messageLimit] 🚫 Tenant ${tenantId} over limit (${used}/${limit}) on ${channel}`);
            return { allowed: false, used, limit, message };
        }

        return { allowed: true, used, limit };

    } catch (err) {
        // Fail open — never block messages due to billing errors
        console.error(`[messageLimit] Unexpected error for tenant ${tenantId}:`, err.message);
        return { allowed: true, used: 0, limit: 99999 };
    }
}

module.exports = { checkMessageLimit, evictCache };

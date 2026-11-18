/**
 * server/routes/superadmin/_shared.js
 *
 * Refactor de estructura (21 octubre 2026, lote verde de archivos
 * monolíticos) -- helpers compartidos entre los sub-routers de
 * superadmin.js, extraídos textuales (cero cambio de comportamiento).
 * El router padre (../superadmin.js) sigue siendo el único punto que
 * aplica `requireSuperAdmin` -- estos helpers no reimplementan ninguna
 * verificación de auth.
 */

const { supabase, supabaseAdmin } = require('../../services/supabaseClient');

// Usa el cliente admin si está disponible para bypassear RLS
const db = supabaseAdmin || supabase;

// 20 agosto 2026 (auditoría STRIDE, Information Disclosure): los ~33
// catch de este archivo devolvían err.message crudo al cliente -- fuga de
// detalle de implementación (nombres de columna, mensajes de Postgrest,
// etc.) a cualquier SUPERADMIN autenticado. Mismo patrón ya usado en
// webchatRoutes.js/billingRoutes.js -- detalle real solo fuera de
// producción.
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ── Pricing constants (used for margin calculations) ──────────
// SECURITY FIX (ISSUE-008): PLAN_PRICES was referenced but never defined, causing ReferenceError
const PLAN_PRICES = { free: 0, starter: 39, pro: 147, enterprise: 297 };

// ── Audit Log Helper ──────────────────────────────────────────
// 18 nov 2026 (A19): el catch de abajo nunca podía correr -- .insert()
// de Supabase resuelve con {error}, no rechaza la promesa, ante un error
// de Postgrest (RLS, columna faltante, constraint). Un log de auditoría
// que falla en silencio es peor que no tenerlo: para SOC 2, hace creer
// que hay trazabilidad cuando no la hay. Se sigue sin tirar a propósito
// (un fallo de auditoría nunca debe bloquear la acción real de
// SuperAdmin que ya se ejecutó), pero ahora el error SÍ se detecta y se
// loguea con detalle real.
const logAdminAction = async (req, action, targetTenantId = null, metadata = {}) => {
    try {
        const adminEmail = req.tenant?.email || req.auth?.email || 'unknown_admin';
        const { error } = await db.from('admin_audit_logs').insert({
            admin_email: adminEmail,
            action,
            target_tenant_id: targetTenantId ? String(targetTenantId) : null,
            metadata,
            created_at: new Date().toISOString()
        });
        if (error) throw error;
    } catch (e) {
        console.error('[SUPERADMIN] Audit log failed:', {
            message: e?.message, code: e?.code, details: e?.details, hint: e?.hint, stack: e?.stack,
            action, targetTenantId
        });
    }
};

// ── Normalize Domain Helper ──────────────────────────────────
const normalizeDomain = (domain) => {
    if (!domain || typeof domain !== 'string') return null;
    let clean = domain.trim().toLowerCase();
    clean = clean.replace(/^(https?:\/\/)?(www\.)?/, ''); // strip http://, https://, www.
    clean = clean.split('/')[0]; // strip path and trailing slash
    return clean || null;
};

// Helper: normaliza config de white label usando columnas canónicas
// con fallback a columnas legacy para retrocompatibilidad
function normalizePartnerBranding(partner) {
    if (!partner) return partner;
    return {
        ...partner,
        // Usar white_label_* como canónico, logo_url como fallback
        resolved_logo_url: partner.white_label_logo_url
            || partner.logo_url
            || null,
        // Usar white_label_primary_color → white_label_brand_color
        // → brand_color como cascada
        resolved_brand_color: partner.white_label_primary_color
            || partner.white_label_brand_color
            || partner.brand_color
            || '#3B82F6',
        resolved_brand_name: partner.white_label_brand_name
            || partner.company_name
            || null,
    };
}

// ── Safe query helper (returns [] on table-not-found) ────────
const safeQuery = async (queryFn) => {
    try {
        const result = await queryFn();
        if (result.error) {
            console.warn('[SUPERADMIN] Query warning:', result.error.message);
            return { data: [], count: 0 };
        }
        return { data: result.data || [], count: result.count || 0 };
    } catch (e) {
        console.warn('[SUPERADMIN] Query exception:', e.message);
        return { data: [], count: 0 };
    }
};

module.exports = {
    supabase,
    supabaseAdmin,
    db,
    isProd,
    safeError,
    PLAN_PRICES,
    logAdminAction,
    normalizeDomain,
    normalizePartnerBranding,
    safeQuery
};

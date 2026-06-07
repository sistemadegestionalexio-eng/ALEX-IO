/**
 * adminConfig.js — Centraliza la configuración de emails SuperAdmin
 * Fix: elimina lista hardcodeada de emails en auth.js, index.js, etc.
 * Usa la variable de entorno SUPERADMIN_EMAILS (comma-separated).
 */

function getConfiguredAdminEmails() {
    const raw = process.env.SUPERADMIN_EMAILS || '';
    const configured = raw
        .split(',')
        .map(email => email.trim().toLowerCase())
        .filter(Boolean);

    if (configured.length > 0) return configured;

    // In production with no SUPERADMIN_EMAILS set, return empty (fail-safe)
    if (process.env.NODE_ENV === 'production') return [];

    // Dev fallback only
    return ['admin@demo.com', 'admin@alex.io'];
}

function isConfiguredAdminEmail(email) {
    if (!email) return false;
    return getConfiguredAdminEmails().includes(String(email).trim().toLowerCase());
}

module.exports = { getConfiguredAdminEmails, isConfiguredAdminEmail };

/**
 * server/routes/superadmin/authRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento. Reseteo de contraseñas
 * (individual y masivo) y listado de usuarios reales de Supabase Auth.
 */
const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const RedisStore = require('rate-limit-redis').default;
const { redis, isRedisEnabled } = require('../../services/redisService');
const { db, supabaseAdmin, safeError, logAdminAction } = require('./_shared');

const resetPasswordLimiter = rateLimit({
    store: isRedisEnabled && redis ? new RedisStore({
        sendCommand: (...args) => redis.call(...args),
    }) : undefined,
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 5, // Max 5 requests per 15 minutes
    message: { error: 'Demasiadas solicitudes de reseteo de contraseña. Por favor, intenta de nuevo más tarde.' },
    standardHeaders: 'draft-7',
    legacyHeaders: false,
});

// ── POST /api/superadmin/reset-password ──────────────────────
// Reset a single tenant's password via Supabase Admin API
router.post('/reset-password', resetPasswordLimiter, async (req, res) => {
    const { tenantId, newPassword } = req.body;

    if (!tenantId) return res.status(400).json({ error: 'tenantId requerido' });
    if (!newPassword || newPassword.length < 8) {
        return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' });
    }

    const adminClient = supabaseAdmin;
    if (!adminClient) {
        return res.status(503).json({ error: 'Se requiere SUPABASE_SERVICE_ROLE_KEY para esta operación' });
    }

    try {
        const { error } = await adminClient.auth.admin.updateUserById(tenantId, {
            password: newPassword
        });

        if (error) throw error;

        console.log(`🔐 [SUPERADMIN] Password reset for tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'password_reset', tenantId);
        res.json({ success: true, message: `Contraseña actualizada para tenant ${tenantId}` });
    } catch (e) {
        console.error('[SUPERADMIN] reset-password error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/send-reset-email ─────────────────────
// Send password reset email via Supabase to a specific tenant
router.post('/send-reset-email', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'email requerido' });

    try {
        const { error } = await db.auth.resetPasswordForEmail(email, {
            redirectTo: `${process.env.ALLOWED_ORIGINS?.split(',')[0] || 'https://app.alexio.online'}/reset-password`
        });

        if (error) throw error;

        console.log(`📧 [SUPERADMIN] Password reset email sent to ${email} by ${req.tenant.email}`);
        await logAdminAction(req, 'send_reset_email', null, { email });
        res.json({ success: true, message: `Email de reseteo enviado a ${email}` });
    } catch (e) {
        console.error('[SUPERADMIN] send-reset-email error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/bulk-reset-passwords ─────────────────
// Send password reset emails to ALL tenants (nuclear option)
// Requires explicit confirmation header
router.post('/bulk-reset-passwords', async (req, res) => {
    // Bloquear en producción a menos que se habilite explícitamente
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_BULK_RESET !== 'true') {
        return res.status(403).json({ error: 'El reseteo masivo de contraseñas está desactivado en producción' });
    }

    const confirm = req.headers['x-confirm-bulk-reset'];
    if (confirm !== 'RESET_ALL_CONFIRMED') {
        return res.status(400).json({
            error: 'Operación peligrosa. Incluye el header: x-confirm-bulk-reset: RESET_ALL_CONFIRMED',
            code: 'MISSING_CONFIRMATION'
        });
    }

    const adminClient = supabaseAdmin;
    if (!adminClient) {
        return res.status(503).json({ error: 'Se requiere SUPABASE_SERVICE_ROLE_KEY para esta operación' });
    }

    try {
        // Get all users from Supabase auth
        const { data: { users }, error: listErr } = await adminClient.auth.admin.listUsers({ perPage: 1000 });
        if (listErr) throw listErr;

        const results = { sent: [], failed: [] };
        const redirectUrl = `${process.env.ALLOWED_ORIGINS?.split(',')[0] || 'https://app.alexio.online'}/reset-password`;


        // SECURITY FIX (ISSUE-002): Use configured admin emails instead of hardcoded list
        const { getConfiguredAdminEmails } = require('../../utils/adminConfig');
        const adminEmails = getConfiguredAdminEmails().map(e => e.toLowerCase());

        for (const user of users) {
            if (!user.email) continue;
            if (adminEmails.includes(user.email.toLowerCase())) {
                results.failed.push({ email: user.email, reason: 'SuperAdmin — skipped' });
                continue;
            }

            try {
                const { error } = await db.auth.resetPasswordForEmail(user.email, { redirectTo: redirectUrl });
                if (error) throw error;
                results.sent.push(user.email);
                // Rate limit: 1 email per 200ms to avoid Supabase limits
                await new Promise(r => setTimeout(r, 200));
            } catch (emailErr) {
                results.failed.push({ email: user.email, reason: emailErr.message });
            }
        }


        console.warn(`🚨 [SUPERADMIN] BULK PASSWORD RESET executed by ${req.tenant.email}. Sent: ${results.sent.length}, Failed: ${results.failed.length}`);
        await logAdminAction(req, 'bulk_reset_passwords', null, {
            sent_count: results.sent.length,
            failed_count: results.failed.length
        });
        res.json({
            success: true,
            sent:    results.sent.length,
            failed:  results.failed.length,
            details: results
        });

    } catch (e) {
        console.error('[SUPERADMIN] bulk-reset-passwords error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── GET /api/superadmin/list-auth-users ──────────────────────
// List all Supabase auth users with their metadata
router.get('/list-auth-users', async (req, res) => {
    const adminClient = supabaseAdmin;
    if (!adminClient) {
        return res.status(503).json({ error: 'Se requiere SUPABASE_SERVICE_ROLE_KEY' });
    }

    try {
        const page = parseInt(req.query.page) || 1;
        const perPage = Math.min(parseInt(req.query.per_page) || 50, 100);

        const { data: { users }, error } = await adminClient.auth.admin.listUsers({ page, perPage });
        if (error) throw error;

        // Return safe subset — no tokens or secrets
        const safeUsers = users.map(u => ({
            id:           u.id,
            email:        u.email,
            created_at:   u.created_at,
            last_sign_in: u.last_sign_in_at,
            confirmed:    !!u.email_confirmed_at,
            role:         u.user_metadata?.role || 'USER',
            plan:         u.user_metadata?.plan || 'FREE'
        }));

        res.json({ users: safeUsers, count: safeUsers.length, page, perPage });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

module.exports = router;

/**
 * server/routes/superadmin.js
 *
 * Montar en index.js:
 *   const superadminRouter = require('./routes/superadmin');
 *   app.use('/api/superadmin', authenticateTenant, superadminRouter);
 *
 * Todos los endpoints verifican role === 'SUPERADMIN'.
 */

const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../services/supabaseClient');

// Usa el cliente admin si está disponible para bypassear RLS
const db = supabaseAdmin || supabase;

// ── Guard ────────────────────────────────────────────────────
const requireSuperAdmin = (req, res, next) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }
    next();
};
router.use(requireSuperAdmin);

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

// ── GET /api/superadmin/tenants ──────────────────────────────
router.get('/tenants', async (req, res) => {
    try {
        // Try public.users first, fallback to auth users via bots table
        let tenants = [];
        
        const usersResult = await safeQuery(() => 
            db.from('users').select(`
                id, email, full_name, company_name, phone,
                plan, subscription_status, trial_ends_at,
                subscription_ends_at, monthly_message_limit,
                monthly_messages_used, created_at, last_login_at
            `).order('created_at', { ascending: false })
        );
        
        if (usersResult.data.length > 0) {
            tenants = usersResult.data;
        } else {
            // Fallback: build tenant list from bots table
            const botsResult = await safeQuery(() =>
                db.from('bots').select('id, tenant_id, name, created_at, status, plan')
                    .order('created_at', { ascending: false })
            );
            
            // Group by tenant_id
            const tenantMap = new Map();
            for (const bot of botsResult.data) {
                const tid = bot.tenant_id || bot.id;
                if (!tenantMap.has(tid)) {
                    tenantMap.set(tid, {
                        id: tid,
                        email: '',
                        full_name: bot.name || tid,
                        company_name: bot.name || '',
                        phone: '',
                        plan: bot.plan || 'free',
                        subscription_status: bot.status || 'active',
                        trial_ends_at: null,
                        subscription_ends_at: null,
                        monthly_message_limit: 100,
                        monthly_messages_used: 0,
                        created_at: bot.created_at,
                        last_login_at: null,
                        _source: 'bots_table'
                    });
                }
            }
            tenants = Array.from(tenantMap.values());
        }

        res.json({ tenants });
    } catch (e) {
        console.error('[SUPERADMIN] /tenants error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── GET /api/superadmin/bots-health ─────────────────────────
router.get('/bots-health', async (req, res) => {
    try {
        // Try whatsapp_sessions first, fallback to bots
        let bots = [];
        
        const sessionsResult = await safeQuery(() =>
            db.from('whatsapp_sessions')
                .select('instance_id, tenant_id, company_name, status, provider, updated_at')
                .order('updated_at', { ascending: false })
        );

        if (sessionsResult.data.length > 0) {
            bots = sessionsResult.data.map(b => ({
                instance_id: b.instance_id,
                tenant_id:   b.tenant_id,
                name:        b.company_name || b.instance_id,
                status:      (b.status || 'OFFLINE').toUpperCase(),
                provider:    b.provider || 'baileys',
                updated_at:  b.updated_at,
            }));
        } else {
            // Fallback: use bots table
            const botsResult = await safeQuery(() =>
                db.from('bots').select('id, tenant_id, name, status, created_at, updated_at')
                    .order('updated_at', { ascending: false })
            );
            bots = botsResult.data.map(b => ({
                instance_id: b.id,
                tenant_id:   b.tenant_id || b.id,
                name:        b.name || b.id,
                status:      (b.status || 'OFFLINE').toUpperCase(),
                provider:    'baileys',
                updated_at:  b.updated_at || b.created_at,
            }));
        }

        res.json({ bots });
    } catch (e) {
        console.error('[SUPERADMIN] /bots-health error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── GET /api/superadmin/stats ────────────────────────────────
router.get('/stats', async (req, res) => {
    try {
        const [usersRes, botsRes, msgsRes] = await Promise.all([
            safeQuery(() => db.from('users').select('id, plan, subscription_status', { count: 'exact' })),
            safeQuery(() => db.from('whatsapp_sessions').select('status', { count: 'exact' })),
            safeQuery(() => db.from('messages')
                .select('id', { count: 'exact' })
                .gte('created_at', new Date(Date.now() - 86400000).toISOString())),
        ]);

        // If users table is empty, try bots as fallback for tenant count
        let users = usersRes.data;
        if (users.length === 0) {
            const botsFallback = await safeQuery(() => db.from('bots').select('id, tenant_id, plan, status'));
            const uniqueTenants = new Map();
            for (const b of botsFallback.data) {
                const tid = b.tenant_id || b.id;
                if (!uniqueTenants.has(tid)) uniqueTenants.set(tid, b);
            }
            users = Array.from(uniqueTenants.values()).map(b => ({
                plan: b.plan || 'free',
                subscription_status: b.status || 'active'
            }));
        }

        let bots = botsRes.data;
        if (bots.length === 0) {
            const botsFallback = await safeQuery(() => db.from('bots').select('status'));
            bots = botsFallback.data;
        }

        const stats = {
            total_tenants:   users.length,
            paid_tenants:    users.filter(u => u.plan === 'pro' || u.plan === 'enterprise').length,
            at_risk:         users.filter(u => u.subscription_status === 'suspended' || u.subscription_status === 'expired').length,
            bots_online:     bots.filter(b => (b.status || '').toUpperCase() === 'ONLINE' || (b.status || '').toUpperCase() === 'CONNECTED').length,
            bots_total:      bots.length,
            messages_today:  msgsRes.count || msgsRes.data.length || 0,
        };

        res.json({ stats });
    } catch (e) {
        console.error('[SUPERADMIN] /stats error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── POST /api/superadmin/tenant-action ──────────────────────
router.post('/tenant-action', async (req, res) => {
    const { tenantId, action, value } = req.body;
    if (!tenantId || !action) {
        return res.status(400).json({ error: 'tenantId y action son requeridos' });
    }

    try {
        let update = {};

        switch (action) {
            case 'set_plan':
                if (!['free','starter','pro','enterprise'].includes(value)) {
                    return res.status(400).json({ error: 'Plan inválido' });
                }
                update = { plan: value };
                break;

            case 'set_status':
                if (!['active','cancelled','expired','suspended'].includes(value)) {
                    return res.status(400).json({ error: 'Status inválido' });
                }
                update = { subscription_status: value };
                break;

            case 'reset_usage':
                update = { monthly_messages_used: 0 };
                break;

            case 'extend_subscription':
                // value = días a extender
                const days = parseInt(value) || 30;
                const newEnd = new Date(Date.now() + days * 86400000).toISOString();
                update = { subscription_ends_at: newEnd, subscription_status: 'active' };
                break;

            default:
                return res.status(400).json({ error: `Acción desconocida: ${action}` });
        }

        update.updated_at = new Date().toISOString();

        // Try users table first, fallback to bots
        const { error } = await db
            .from('users')
            .update(update)
            .eq('id', tenantId);

        if (error) {
            // Fallback: update bots table
            const { error: botsErr } = await db
                .from('bots')
                .update(update)
                .eq('tenant_id', tenantId);
            if (botsErr) throw botsErr;
        }

        console.log(`[SUPERADMIN] ${action} → tenant ${tenantId} → ${JSON.stringify(update)} by ${req.tenant.email}`);
        res.json({ success: true, action, tenantId, applied: update });

    } catch (e) {
        console.error('[SUPERADMIN] /tenant-action error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── POST /api/superadmin/reset-password ──────────────────────
// Reset a single tenant's password via Supabase Admin API
router.post('/reset-password', async (req, res) => {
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
        res.json({ success: true, message: `Contraseña actualizada para tenant ${tenantId}` });
    } catch (e) {
        console.error('[SUPERADMIN] reset-password error:', e.message);
        res.status(500).json({ error: e.message });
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
        res.json({ success: true, message: `Email de reseteo enviado a ${email}` });
    } catch (e) {
        console.error('[SUPERADMIN] send-reset-email error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── POST /api/superadmin/bulk-reset-passwords ─────────────────
// Send password reset emails to ALL tenants (nuclear option)
// Requires explicit confirmation header
router.post('/bulk-reset-passwords', async (req, res) => {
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

        for (const user of users) {
            if (!user.email) continue;
            // Skip superadmin emails
            const adminEmails = ['visasytrabajos@gmail.com', 'admin@alex.io', 'admin@demo.com'];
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
        res.json({
            success: true,
            sent:    results.sent.length,
            failed:  results.failed.length,
            details: results
        });

    } catch (e) {
        console.error('[SUPERADMIN] bulk-reset-passwords error:', e.message);
        res.status(500).json({ error: e.message });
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
        res.status(500).json({ error: e.message });
    }
});

// ── GET /api/superadmin/billing-overview ──────────────────────
// Returns billing status for ALL tenants — the SuperAdmin billing dashboard
router.get('/billing-overview', async (req, res) => {
    try {
        const { data, error } = await db
            .from('users')
            .select(`
                id, email, company_name, plan,
                subscription_status, subscription_ends_at,
                monthly_message_limit, monthly_messages_used,
                campaign_credits_balance, webchat_enabled,
                last_payment_at, payment_provider,
                stripe_customer_id, mp_subscription_id,
                created_at
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;

        // Enrich with payment history
        const tenantIds = (data || []).map(u => u.id);
        const { data: payments } = await db
            .from('payments')
            .select('tenant_id, amount_usd, status, created_at, provider, type')
            .in('tenant_id', tenantIds)
            .order('created_at', { ascending: false });

        const paymentsByTenant = {};
        for (const p of payments || []) {
            if (!paymentsByTenant[p.tenant_id]) paymentsByTenant[p.tenant_id] = [];
            if (paymentsByTenant[p.tenant_id].length < 3) paymentsByTenant[p.tenant_id].push(p);
        }

        const enriched = (data || []).map(u => ({
            ...u,
            usage_pct: u.monthly_message_limit > 0
                ? Math.round((u.monthly_messages_used / u.monthly_message_limit) * 100)
                : 0,
            recent_payments: paymentsByTenant[u.id] || []
        }));

        // Summary stats
        const stats = {
            total:       enriched.length,
            paid:        enriched.filter(u => ['pro', 'enterprise'].includes(u.plan)).length,
            free:        enriched.filter(u => !u.plan || u.plan === 'free' || u.plan === 'starter').length,
            expired:     enriched.filter(u => u.subscription_status === 'expired').length,
            grace:       enriched.filter(u => u.subscription_status === 'grace_period').length,
            mrr_usd:     enriched.filter(u => u.plan === 'pro').length * 147 +
                         enriched.filter(u => u.plan === 'enterprise').length * 297
        };

        res.json({ tenants: enriched, stats });
    } catch (e) {
        console.error('[SUPERADMIN] billing-overview error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── POST /api/superadmin/set-plan ─────────────────────────────
// Manually override a tenant's plan
router.post('/set-plan', async (req, res) => {
    const { tenantId, plan, months = 1 } = req.body;
    const VALID_PLANS = ['free', 'starter', 'pro', 'enterprise'];
    const PLAN_LIMITS = { free: 0, starter: 1500, pro: 15000, enterprise: 40000 };

    if (!tenantId || !VALID_PLANS.includes(plan)) {
        return res.status(400).json({ error: 'tenantId y plan válido requeridos' });
    }

    const endsAt = new Date();
    endsAt.setMonth(endsAt.getMonth() + months);

    try {
        const { error } = await db.from('users').update({
            plan,
            subscription_status:   plan === 'free' ? 'expired' : 'active',
            monthly_message_limit: PLAN_LIMITS[plan] || 0,
            subscription_ends_at:  plan === 'free' ? null : endsAt.toISOString(),
            updated_at:            new Date().toISOString()
        }).eq('id', tenantId);

        if (error) throw error;

        console.log(`🔧 [SUPERADMIN] Plan ${plan} set for tenant ${tenantId} by ${req.tenant.email}`);
        res.json({ success: true, message: `Plan ${plan} activado para tenant ${tenantId}` });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ── POST /api/superadmin/add-credits ──────────────────────────
// Manually add campaign credits to a tenant
router.post('/add-credits', async (req, res) => {
    const { tenantId, credits } = req.body;
    if (!tenantId || !credits || credits <= 0) {
        return res.status(400).json({ error: 'tenantId y credits > 0 requeridos' });
    }

    try {
        const { data: user } = await db.from('users').select('campaign_credits_balance').eq('id', tenantId).single();
        const newBalance = (user?.campaign_credits_balance || 0) + parseInt(credits);

        const { error } = await db.from('users')
            .update({ campaign_credits_balance: newBalance })
            .eq('id', tenantId);

        if (error) throw error;

        console.log(`💰 [SUPERADMIN] Added ${credits} credits to tenant ${tenantId} by ${req.tenant.email}`);
        res.json({ success: true, new_balance: newBalance });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;

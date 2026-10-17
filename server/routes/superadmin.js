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
const { redis, isRedisEnabled } = require('../services/redisService');
const rateLimit = require('express-rate-limit');
const RedisStore = require('rate-limit-redis').default;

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

// ── Pricing constants (used for margin calculations) ──────────
// SECURITY FIX (ISSUE-008): PLAN_PRICES was referenced but never defined, causing ReferenceError
const PLAN_PRICES = { free: 0, starter: 39, pro: 147, enterprise: 297 };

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

// ── Guard ────────────────────────────────────────────────────
const requireSuperAdmin = (req, res, next) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }

    // Bloquear bulk reset en producción a menos que ALLOW_BULK_RESET === 'true'
    if (req.path.includes('bulk-reset-passwords') &&
        process.env.NODE_ENV === 'production' &&
        process.env.ALLOW_BULK_RESET !== 'true') {
        return res.status(403).json({ error: 'El reseteo masivo de contraseñas está desactivado en producción' });
    }

    next();
};
router.use(requireSuperAdmin);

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

// ── Audit Log Helper ──────────────────────────────────────────
const logAdminAction = async (req, action, targetTenantId = null, metadata = {}) => {
    try {
        const adminEmail = req.tenant?.email || req.auth?.email || 'unknown_admin';
        await db.from('admin_audit_logs').insert({
            admin_email: adminEmail,
            action,
            target_tenant_id: targetTenantId ? String(targetTenantId) : null,
            metadata,
            created_at: new Date().toISOString()
        });
    } catch (e) {
        console.error('[SUPERADMIN] Audit log failed:', e.message);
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
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    try {
        // Try public.users first, fallback to auth users via bots table
        let tenants = [];
        let total = 0;
        
        const usersResult = await safeQuery(() => 
            db.from('users').select(`
                id, email, full_name, company_name, phone,
                plan, subscription_status, trial_ends_at,
                subscription_ends_at, monthly_message_limit,
                monthly_messages_used, created_at, last_login_at
            `, { count: 'exact' })
            .order('created_at', { ascending: false })
            .range(from, to)
        );
        
        if (usersResult.data && usersResult.data.length > 0) {
            tenants = usersResult.data.map(u => ({
                ...u,
                tenant_id: u.id,
                nombre: u.full_name || u.company_name || 'Sin nombre'
            }));
            total = usersResult.count || tenants.length;
        } else {
            // Fallback: build tenant list from bots table
            const botsResult = await safeQuery(() =>
                db.from('bots').select('id, tenant_id, name, created_at, status, plan', { count: 'exact' })
                    .order('created_at', { ascending: false })
                    .range(from, to)
            );
            
            // Group by tenant_id
            const tenantMap = new Map();
            for (const bot of botsResult.data || []) {
                const tid = bot.tenant_id || bot.id;
                if (!tenantMap.has(tid)) {
                    tenantMap.set(tid, {
                        id: tid,
                        tenant_id: tid,
                        email: '',
                        full_name: bot.name || tid,
                        nombre: bot.name || tid,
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
            total = botsResult.count || tenants.length;
        }

        res.json({
            tenants,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (e) {
        console.error('[SUPERADMIN] /tenants error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── GET /api/superadmin/bots-health ─────────────────────────
router.get('/bots-health', async (req, res) => {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const from = (page - 1) * limit;
    const to = from + limit;

    try {
        // Antes esto también consultaba `bots` (id/tenant_id/name/status/
        // created_at/updated_at) y trataba de cruzarla con
        // `whatsapp_sessions` por `sessionsMap.get(b.id)` -- pero `bots.id`
        // es un UUID propio, distinto de `instance_id` (formato
        // `v5_<uuid>`), confirmado ya en otra investigación de este mismo
        // proyecto (0 de 15 bots coincidían) -- ese cruce nunca podía
        // encontrar nada. Encima `bots.updated_at` no existe como columna
        // real, así que la query fallaba siempre (vía safeQuery, quedaba en
        // silencio con `data:[]`) -- el bloque de abajo nunca aportaba
        // nada, solo generaba el warning en cada request. `whatsapp_sessions`
        // ya tiene todo lo que esta pantalla necesita (estado real de
        // conexión, provider, última actividad) -- mismo criterio ya
        // aplicado en /my-connectors y /connector-overview.
        const sessionsResult = await safeQuery(() =>
            db.from('whatsapp_sessions')
                .select('instance_id, tenant_id, company_name, status, provider, updated_at')
                .order('updated_at', { ascending: false })
        );

        const mergedBots = (sessionsResult.data || []).map(s => ({
            instance_id: s.instance_id,
            tenant_id:   s.tenant_id,
            name:        s.company_name || s.instance_id,
            status:      (s.status || 'OFFLINE').toUpperCase(),
            provider:    s.provider || 'baileys',
            updated_at:  s.updated_at,
        }));

        const paginatedBots = mergedBots.slice(from, to);
        const total = mergedBots.length;

        res.json({
            bots: paginatedBots,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            }
        });
    } catch (e) {
        console.error('[SUPERADMIN] /bots-health error:', e.message);
        res.status(500).json({ error: safeError(e) });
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
            // 22 agosto 2026: mismo bug de casing mixto ya documentado más
            // abajo en /billing-overview -- normalizar antes de comparar.
            paid_tenants:    users.filter(u => ['pro', 'enterprise'].includes(String(u.plan || '').toLowerCase())).length,
            at_risk:         users.filter(u => u.subscription_status === 'suspended' || u.subscription_status === 'expired').length,
            bots_online:     bots.filter(b => (b.status || '').toUpperCase() === 'ONLINE' || (b.status || '').toUpperCase() === 'CONNECTED').length,
            bots_total:      bots.length,
            messages_today:  msgsRes.count || msgsRes.data.length || 0,
        };

        res.json({ stats });
    } catch (e) {
        console.error('[SUPERADMIN] /stats error:', e.message);
        res.status(500).json({ error: safeError(e) });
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
        await logAdminAction(req, `tenant_action:${action}`, tenantId, { applied: update });
        res.json({ success: true, action, tenantId, applied: update });

    } catch (e) {
        console.error('[SUPERADMIN] /tenant-action error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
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
        const { getConfiguredAdminEmails } = require('../utils/adminConfig');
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

        // 2 sep 2026: info de "Plan Closer" (sección 128, CLAUDE.md) --
        // teléfono/email de contacto que deja el closer al tocar el
        // paywall, para que el SuperAdmin pueda hacer seguimiento
        // comercial sin abrir Supabase a mano.
        // 11 sep 2026: se suma `campaigns_purchased` a esta misma query (una
        // sola query batch, ya existente para Plan Closer) -- así la ficha
        // de cada tenant en BillingAdmin.tsx puede mostrar/prender el addon
        // de Campañas sin una consulta aparte.
        const { data: closerSettings } = await db
            .from('business_settings')
            .select('tenant_id, closer_mode_enabled, closer_contact_phone, closer_contact_email, closer_free_leads_used, closer_paid_campaign_credits, campaigns_purchased')
            .in('tenant_id', tenantIds);
        const closerByTenant = {};
        for (const c of closerSettings || []) closerByTenant[c.tenant_id] = c;

        const enriched = (data || []).map(u => ({
            ...u,
            usage_pct: u.monthly_message_limit > 0
                ? Math.round((u.monthly_messages_used / u.monthly_message_limit) * 100)
                : 0,
            recent_payments: paymentsByTenant[u.id] || [],
            closer: closerByTenant[u.id] || null,
            campaigns_purchased: !!closerByTenant[u.id]?.campaigns_purchased
        }));

        // 22 agosto 2026: users.plan tiene mayúscula y minúscula mezcladas en
        // la base -- activatePlan() (pagos reales vía webhook) escribe en
        // minúscula, /set-plan (SuperAdmin manual) escribe en MAYÚSCULA a
        // propósito. Comparar sin normalizar dejaba tenants uppercase fuera
        // de "paid" Y de "free" a la vez (desaparecían de las 2 métricas),
        // y el MRR quedaba subestimado. Mismo bug/fix ya aplicado hoy en
        // BillingTab.jsx, WebBotConnect.jsx y EnterpriseMeta.tsx.
        const planLower = u => String(u.plan || '').toLowerCase();

        // Summary stats
        const stats = {
            total:       enriched.length,
            paid:        enriched.filter(u => ['pro', 'enterprise'].includes(planLower(u))).length,
            free:        enriched.filter(u => !u.plan || planLower(u) === 'free' || planLower(u) === 'starter').length,
            expired:     enriched.filter(u => u.subscription_status === 'expired').length,
            grace:       enriched.filter(u => u.subscription_status === 'grace_period').length,
            mrr_usd:     enriched.filter(u => planLower(u) === 'pro').length * 147 +
                         enriched.filter(u => planLower(u) === 'enterprise').length * 297
        };

        res.json({ tenants: enriched, stats });
    } catch (e) {
        console.error('[SUPERADMIN] billing-overview error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/set-plan ─────────────────────────────
// Manually override a tenant's plan
router.post('/set-plan', async (req, res) => {
    const { tenantId, months = 1, referralPartnerId } = req.body;
    // Mayúscula a propósito -- todo el resto del sistema (req.tenant.plan
    // vía planResolver.js, hasAddon(), etc.) compara en mayúscula. Antes
    // esto escribía en minúscula, lo que en la práctica dejaba a
    // planResolver.js sin forma de reconocer 'ENTERPRISE' acá adentro
    // hasta que se normaliza en la lectura -- se acepta cualquier casing
    // de entrada para no romper al frontend viejo que todavía manda
    // minúscula.
    const plan = String(req.body.plan || '').toUpperCase();
    const VALID_PLANS = ['FREE', 'STARTER', 'PRO', 'ENTERPRISE'];
    const PLAN_LIMITS = { FREE: 0, STARTER: 1500, PRO: 15000, ENTERPRISE: 40000 };

    if (!tenantId || !VALID_PLANS.includes(plan)) {
        return res.status(400).json({ error: 'tenantId y plan válido requeridos' });
    }

    const endsAt = new Date();
    endsAt.setMonth(endsAt.getMonth() + months);

    try {
        const { error } = await db.from('users').update({
            plan,
            subscription_status:   plan === 'FREE' ? 'expired' : 'active',
            monthly_message_limit: PLAN_LIMITS[plan] || 0,
            subscription_ends_at:  plan === 'FREE' ? null : endsAt.toISOString(),
            updated_at:            new Date().toISOString()
        }).eq('id', tenantId);

        if (error) throw error;

        console.log(`🔧 [SUPERADMIN] Plan ${plan} set for tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'set_plan', tenantId, { plan, months });

        // 1 sep 2026: alta manual por transferencia bancaria -- no pasa por
        // ningún webhook, así que sin esto nunca generaba comisión de
        // afiliado. Mismo motor real (commissionEngine.js) que ya usan
        // PayPal/MercadoPago/etc. -- si el tenant no tenía un referral
        // todavía (venta directa por transferencia, no por link de
        // afiliado), se crea uno ya en estado "paying" con el partner que
        // el SuperAdmin eligió a mano.
        let commissionResult = null;
        if (referralPartnerId && plan !== 'FREE') {
            try {
                const PLANS = require('../config/plans');
                const { markReferralConverted, generateCommission } = require('../services/commissionEngine');

                const { data: partner, error: partnerErr } = await db
                    .from('partners')
                    .select('id')
                    .eq('id', referralPartnerId)
                    .single();

                if (partnerErr || !partner) {
                    console.warn(`⚠️ [SUPERADMIN] referralPartnerId ${referralPartnerId} no encontrado -- se activó el plan igual, sin comisión.`);
                } else {
                    const { data: existingReferral } = await db
                        .from('referrals')
                        .select('id')
                        .eq('tenant_id', tenantId)
                        .maybeSingle();

                    if (!existingReferral) {
                        await db.from('referrals').insert({
                            partner_id: referralPartnerId,
                            tenant_id: tenantId,
                            referred_user_id: tenantId,
                            attribution_source: 'manual_superadmin',
                            referral_code: 'manual',
                            conversion_status: 'paying',
                            converted_at: new Date().toISOString()
                        });
                    } else {
                        await markReferralConverted({ tenantId });
                    }

                    const realPlan = PLANS.getPlan(plan);
                    commissionResult = await generateCommission({
                        tenantId,
                        invoiceId: `manual-${Date.now()}`,
                        subscriptionId: null,
                        amount: realPlan ? realPlan.price_monthly : 0,
                        currency: 'USD',
                        billingProvider: 'manual_transfer'
                    });
                }
            } catch (commErr) {
                console.error('❌ [SUPERADMIN] Error generando comisión manual:', commErr.message);
            }
        }

        res.json({
            success: true,
            message: `Plan ${plan} activado para tenant ${tenantId}`,
            commissionGenerated: !!commissionResult
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/set-addon ────────────────────────────
// Prende/apaga un addon pago aparte (seguimiento, campañas) para un
// tenant puntual. No hay billing de addons automatizado todavía (13
// julio 2026, ver CLAUDE.md sección 11/26) -- este es el único lugar
// donde hoy se puede activar cualquiera de los dos sin tocar Supabase a
// mano. Enterprise ya los tiene incluidos automáticamente (ver
// server/services/addonAccess.js) y no necesita pasar por acá.
// 2 sep 2026: 'closer_mode_enabled' no es un addon pago como los demás --
// activa el dashboard restringido de "Plan Closer" (ver
// middleware/auth.js's enrichWithCloserMode() y
// SaasDashboard.jsx's CLOSER_ALLOWED_TABS). Se reusa este mismo endpoint
// genérico (tenantId + columna boolean en business_settings) en vez de
// crear uno nuevo -- el mecanismo de guardado es idéntico.
const VALID_ADDONS = ['followup_agent_purchased', 'campaigns_purchased', 'voice_agent_purchased', 'telnyx_sms_purchased', 'whatsapp_groups_purchased', 'closer_mode_enabled', 'outbound_dialer_purchased', 'language_tutor_purchased', 'interview_coach_purchased'];
router.post('/set-addon', async (req, res) => {
    const { tenantId, addon, enabled } = req.body;

    if (!tenantId || !VALID_ADDONS.includes(addon) || typeof enabled !== 'boolean') {
        return res.status(400).json({ error: `tenantId, addon (${VALID_ADDONS.join(' | ')}) y enabled (boolean) requeridos` });
    }

    try {
        const { error } = await db
            .from('business_settings')
            .upsert({ tenant_id: tenantId, [addon]: enabled }, { onConflict: 'tenant_id' });

        if (error) throw error;

        console.log(`🔧 [SUPERADMIN] Addon ${addon}=${enabled} set for tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'set_addon', tenantId, { addon, enabled });
        res.json({ success: true, addon, enabled });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/add-credits ──────────────────────────
// Manually add campaign credits to a tenant
router.post('/add-credits', async (req, res) => {
    const { tenantId, credits } = req.body;
    // SECURITY FIX (ISSUE-017): Validate credits is a finite integer within a safe range
    const creditsInt = parseInt(credits, 10);
    if (!tenantId || !credits || creditsInt <= 0 || !Number.isFinite(creditsInt)) {
        return res.status(400).json({ error: 'tenantId y credits > 0 requeridos' });
    }
    if (creditsInt > 50000) {
        return res.status(400).json({ error: 'Máximo 50.000 créditos por operación. Para más, realiza múltiples asignaciones.' });
    }

    try {
        const { data: user } = await db.from('users').select('campaign_credits_balance').eq('id', tenantId).single();
        const newBalance = (user?.campaign_credits_balance || 0) + creditsInt;

        const { error } = await db.from('users')
            .update({ campaign_credits_balance: newBalance })
            .eq('id', tenantId);

        if (error) throw error;

        console.log(`💰 [SUPERADMIN] Added ${creditsInt} credits to tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'add_credits', tenantId, { credits_added: creditsInt, new_balance: newBalance });
        res.json({ success: true, new_balance: newBalance });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── GET /api/superadmin/ai-costs-detail ──────────────────────
router.get('/ai-costs-detail', async (req, res) => {
    try {
        const since = new Date();
        since.setDate(since.getDate() - 30);

        const { data: logs } = await db
            .from('ai_usage_logs')
            .select('tenant_id, instance_id, provider, model, tokens_in, tokens_out, total_tokens, cost_usd, created_at')
            .gte('created_at', since.toISOString());

        const { data: users } = await db
            .from('users')
            .select('id, email, plan, worker_id');

        const userMap = {};
        for (const u of users || []) userMap[u.id] = u;

        const byTenant = {};
        for (const log of logs || []) {
            const tid = log.tenant_id;
            if (!byTenant[tid]) {
                const user = userMap[tid] || {};
                byTenant[tid] = {
                    tenant_id: tid,
                    email:     user.email || tid,
                    plan:      user.plan  || 'free',
                    worker_id: user.worker_id || null,
                    cost_usd:  0,
                    tokens:    0,
                    messages:  0
                };
            }
            byTenant[tid].cost_usd += log.cost_usd || 0;
            byTenant[tid].tokens   += log.total_tokens || 0;
            byTenant[tid].messages += 1;
        }

        const costs = Object.values(byTenant).map((c) => ({
            ...c,
            cost_usd: Math.round(c.cost_usd * 10000) / 10000,
            margin:   (PLAN_PRICES[c.plan] || 0) - c.cost_usd
        })).sort((a, b) => b.cost_usd - a.cost_usd);

        res.json({ costs });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── GET /api/superadmin/workers ───────────────────────────────
// Faltaba -- ControlCenter.tsx (pestaña "Workers") ya llama a esta ruta
// desde que se escribió, pero acá solo existían POST/PATCH -- cualquier
// carga de esa pestaña tiraba 404 real, confirmado en logs de producción.
router.get('/workers', async (req, res) => {
    try {
        const { data, error } = await db.from('workers').select('*').order('id', { ascending: true });
        if (error) throw error;
        res.json({ workers: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/workers ──────────────────────────────
router.post('/workers', async (req, res) => {
    const { id, name, url, max_bots, region } = req.body;
    if (!id || !name || !url) return res.status(400).json({ error: 'id, name y url requeridos' });
    try {
        const { error } = await db.from('workers').insert({
            id, name, url,
            max_bots:     max_bots || 20,
            current_bots: 0,
            region:       region || 'us-east',
            status:       'active',
            created_at:   new Date().toISOString()
        });
        if (error) throw error;
        await logAdminAction(req, 'create_worker', null, { id, name, url, max_bots, region });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── PATCH /api/superadmin/workers/:id ────────────────────────
router.patch('/workers/:id', async (req, res) => {
    const { id } = req.params;
    const { status, max_bots, name, url } = req.body;
    try {
        const { error } = await db.from('workers')
            .update({ status, max_bots, name, url, updated_at: new Date().toISOString() })
            .eq('id', id);
        if (error) throw error;
        await logAdminAction(req, 'update_worker', null, { id, status, max_bots, name, url });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/move-tenant ─────────────────────────
router.post('/move-tenant', async (req, res) => {
    const { tenantId, fromWorker, toWorker } = req.body;
    if (!tenantId || !toWorker) return res.status(400).json({ error: 'tenantId y toWorker requeridos' });

    try {
        // Find tenant by email or UUID
        let tid = tenantId;
        if (tenantId.includes('@')) {
            const { data: user } = await db.from('users').select('id').eq('email', tenantId).single();
            if (!user) return res.status(404).json({ error: 'Tenant no encontrado' });
            tid = user.id;
        }

        // Move tenant
        const { error } = await db.from('users')
            .update({ worker_id: toWorker, updated_at: new Date().toISOString() })
            .eq('id', tid);
        if (error) throw error;

        // Update worker bot counts (RPCs definidos en control_center_schema.sql,
        // ambos con GREATEST(0, ...) / suma simple para evitar contadores negativos)
        if (fromWorker) {
            const { error: decErr } = await db.rpc('decrement_worker_bots', { p_worker_id: fromWorker });
            if (decErr) console.warn(`⚠️ [SUPERADMIN] No se pudo decrementar current_bots de ${fromWorker}:`, decErr.message);
        }
        const { error: incErr } = await db.rpc('increment_worker_bots', { p_worker_id: toWorker });
        if (incErr) console.warn(`⚠️ [SUPERADMIN] No se pudo incrementar current_bots de ${toWorker}:`, incErr.message);

        console.log(`🔀 [SUPERADMIN] Tenant ${tid} moved from ${fromWorker} to ${toWorker} by ${req.tenant.email}`);
        await logAdminAction(req, 'move_tenant', tid, { fromWorker, toWorker });
        res.json({ success: true, message: `Tenant migrado a ${toWorker}` });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/apply-promo ─────────────────────────
router.post('/apply-promo', async (req, res) => {
    const { tenantId, type, description, expires_days } = req.body;
    if (!tenantId || !type) return res.status(400).json({ error: 'tenantId y type requeridos' });

    try {
        let tid = tenantId;
        if (tenantId.includes('@')) {
            const { data: user } = await db.from('users').select('id').eq('email', tenantId).single();
            if (!user) return res.status(404).json({ error: 'Tenant no encontrado' });
            tid = user.id;
        }

        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + (expires_days || 30));

        // Apply promo based on type
        const updates = { updated_at: new Date().toISOString() };
        if (type === 'webchat_free')   updates.webchat_enabled = true;
        if (type === 'extra_credits')  updates.campaign_credits_balance = db.rpc ? 0 : undefined; // use RPC below
        if (type === 'discount_100')   { updates.plan = 'PRO'; updates.subscription_status = 'active'; updates.subscription_ends_at = expiresAt.toISOString(); updates.monthly_message_limit = 15000; }
        if (type === 'extra_messages') { /* handled via message limit bump */ }

        if (Object.keys(updates).length > 1) {
            await db.from('users').update(updates).eq('id', tid);
        }

        // Add credits if needed
        if (type === 'extra_credits') {
            await db.rpc('increment_user_credits', { p_user_id: tid, p_credits: 1000 })
                .catch(async () => {
                    const { data: u } = await db.from('users').select('campaign_credits_balance').eq('id', tid).single();
                    await db.from('users').update({ campaign_credits_balance: (u?.campaign_credits_balance || 0) + 1000 }).eq('id', tid);
                });
        }

        if (type === 'extra_messages') {
            const { data: u } = await db.from('users').select('monthly_message_limit').eq('id', tid).single();
            await db.from('users').update({ monthly_message_limit: (u?.monthly_message_limit || 0) + 5000 }).eq('id', tid);
        }

        // Log promo
        await db.from('promotions').insert({
            tenant_id:   tid,
            type,
            description: description || '',
            expires_at:  expiresAt.toISOString(),
            applied_by:  req.tenant.email,
            created_at:  new Date().toISOString()
        }).catch(() => {}); // Table may not exist yet

        console.log(`🎁 [SUPERADMIN] Promo ${type} applied to tenant ${tid} by ${req.tenant.email}`);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/update-plan-config ───────────────────
router.post('/update-plan-config', async (req, res) => {
    const { plan, price, discount, limit } = req.body;
    try {
        await db.from('plan_configs').upsert({
            plan_key:  plan,
            price_usd: price,
            discount_pct: discount || 0,
            message_limit: limit,
            updated_at: new Date().toISOString()
        }, { onConflict: 'plan_key' }).catch(() => {}); // Table may not exist yet
        await logAdminAction(req, 'update_plan_config', null, { plan, price, discount, limit });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── GET /api/superadmin/alerts ────────────────────────────────
router.get('/alerts', async (req, res) => {
    try {
        const alerts = [];

        // Check tenants over 90% message limit
        const { data: users } = await db
            .from('users')
            .select('id, email, plan, monthly_messages_used, monthly_message_limit')
            .gt('monthly_message_limit', 0);

        for (const u of users || []) {
            const pct = (u.monthly_messages_used / u.monthly_message_limit) * 100;
            if (pct >= 100) {
                alerts.push({ id: `limit_${u.id}`, type: 'limit_reached', tenant_id: u.email || u.id, message: `Límite agotado: ${u.email} (${u.plan}) usó ${u.monthly_messages_used}/${u.monthly_message_limit} mensajes`, created_at: new Date().toISOString() });
            } else if (pct >= 90) {
                alerts.push({ id: `limit90_${u.id}`, type: 'limit_90pct', tenant_id: u.email || u.id, message: `Al 90% del límite: ${u.email} (${u.plan}) usó ${u.monthly_messages_used}/${u.monthly_message_limit} mensajes`, created_at: new Date().toISOString() });
            }
        }

        // Check workers at capacity
        const { data: workers } = await db.from('workers').select('*');
        for (const w of workers || []) {
            if (w.current_bots >= w.max_bots * 0.9) {
                alerts.push({ id: `worker_${w.id}`, type: 'worker_full', tenant_id: 'system', message: `Worker ${w.name} al ${Math.round((w.current_bots/w.max_bots)*100)}% de capacidad (${w.current_bots}/${w.max_bots} bots)`, created_at: new Date().toISOString() });
            }
        }

        // Check AI cost overruns (cost > 40% of plan revenue)
        const since = new Date();
        since.setDate(since.getDate() - 30);
        const { data: costs } = await db.from('ai_usage_logs').select('tenant_id, cost_usd').gte('created_at', since.toISOString());
        const costByTenant = {};
        for (const c of costs || []) costByTenant[c.tenant_id] = (costByTenant[c.tenant_id] || 0) + (c.cost_usd || 0);

        for (const [tid, cost] of Object.entries(costByTenant)) {
            const user = (users || []).find(u => u.id === tid);
            const revenue = PLAN_PRICES[user?.plan || 'free'] || 0;
            if (revenue > 0 && cost > revenue * 0.4) {
                alerts.push({ id: `cost_${tid}`, type: 'cost_overrun', tenant_id: user?.email || tid, message: `Costo IA alto: $${cost.toFixed(2)} vs $${revenue} revenue (${Math.round(cost/revenue*100)}% del ingreso)`, created_at: new Date().toISOString() });
            }
        }

        res.json({ alerts, count: alerts.length });
    } catch (e) {
        res.status(500).json({ error: safeError(e), alerts: [] });
    }
});

// ── PATCH /api/superadmin/alerts/:id ─────────────────────────
router.patch('/alerts/:id', async (req, res) => {
    // Alerts are computed in real-time — "resolving" just acknowledges
    await logAdminAction(req, 'acknowledge_alert', null, { alertId: req.params.id });
    res.json({ success: true, message: 'Alerta marcada como resuelta' });
});

// ── GET /api/superadmin/partners ──────────────────────────────
router.get('/partners', async (req, res) => {
    try {
        const { data, error } = await db
            .from('partners')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ partners: data || [] });
    } catch (e) {
        console.error('[SUPERADMIN] /partners error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partner-action ───────────────────────
router.post('/partner-action', async (req, res) => {
    const { partnerId, action, value } = req.body;
    if (!partnerId || !action) return res.status(400).json({ error: 'Faltan parámetros' });

    try {
        let update = {};
        if (action === 'set_type') update.type = value;
        if (action === 'set_status') update.status = value;

        if (Object.keys(update).length > 0) {
            update.updated_at = new Date().toISOString();
            const { error } = await db.from('partners').update(update).eq('id', partnerId);
            if (error) throw error;
        }

        await logAdminAction(req, `partner_action:${action}`, null, { partnerId, value });
        res.json({ success: true, message: `Partner ${partnerId} actualizado.` });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/create-full ──────────────────────
router.post('/partners/create-full', async (req, res) => {
    try {
        const { email, password, company_name, type, website } = req.body;
        if (!email || !password || !company_name) {
            return res.status(400).json({ error: 'Faltan parámetros: email, password, company_name' });
        }

        if (!supabaseAdmin) {
            return res.status(503).json({ error: 'Falta SUPABASE_SERVICE_ROLE_KEY' });
        }

        // 1. Create User in Supabase Auth
        const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { role: 'PARTNER', plan: 'PRO' }
        });

        if (authError) {
            return res.status(400).json({ error: authError.message });
        }

        const userId = authData.user.id;

        // 2. Insert into public.users (using upsert to avoid duplicate key violations from automatic triggers)
        const { error: insertUserError } = await db.from('users').upsert({
            id: userId,
            email,
            full_name: company_name,
            company_name,
            plan: 'pro',
            subscription_status: 'active',
            monthly_message_limit: 15000,
            monthly_messages_used: 0
        });

        if (insertUserError) {
            console.warn('[SUPERADMIN] Error insertando usuario en tabla public.users:', insertUserError.message);
        }

        // 3. Insert into partners
        const baseCode = company_name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
        const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
        const referralCode = `${baseCode}${suffix}`;
        const referralSlug = referralCode.toLowerCase();
        const cleanDomain = normalizeDomain(website);

        const { data: partner, error: partnerError } = await db
            .from('partners')
            .insert({
                user_id: userId,
                type: type || 'reseller',
                referral_code: referralCode,
                referral_slug: referralSlug,
                company_name: company_name,
                custom_domain: cleanDomain,
                status: 'active',
                is_white_label: (type === 'reseller'),
                payout_email: email,
                logo_url: req.body.logo_url || null,
                white_label_logo_url: req.body.logo_url || null,
                brand_color: req.body.brand_color || '#3B82F6',
                white_label_brand_color: req.body.brand_color || '#3B82F6',
                white_label_primary_color: req.body.brand_color || '#3B82F6'
            })
            .select()
            .single();

        if (partnerError) {
            return res.status(400).json({ error: partnerError.message });
        }

        await logAdminAction(req, 'create_partner_full', userId, { company_name, type, website });
        res.status(201).json({ success: true, partner, user_id: userId });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/create-full error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/create ──────────────────────
router.post('/partners/create', async (req, res) => {
    try {
        const { user_id, company_name, type } = req.body;
        if (!user_id || !company_name) return res.status(400).json({ error: 'Faltan parámetros user_id o company_name' });

        const baseCode = company_name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
        const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
        const referralCode = `${baseCode}${suffix}`;
        const referralSlug = referralCode.toLowerCase();

        const { data: partner, error } = await db
            .from('partners')
            .insert({
                user_id: user_id,
                type: type || 'reseller',
                referral_code: referralCode,
                referral_slug: referralSlug,
                company_name: company_name,
                status: 'active',
                is_white_label: (type === 'reseller'),
                payout_email: 'payout@example.com' // Dummy, they can update later
            })
            .select()
            .single();

        if (error) throw error;
        
        // Asignar el rol PARTNER al usuario si no lo tiene (opcional, o confiar en claims)
        // Ya que la tabla auth.users es de supabase, quizas req.auth deba manejar el rol, 
        // pero vamos a setear raw_user_meta_data si es posible:
        try {
            if (supabaseAdmin) {
                const { data: userObj } = await supabaseAdmin.auth.admin.getUserById(user_id);
                if (userObj && userObj.user) {
                    let meta = userObj.user.user_metadata || {};
                    if (meta.role !== 'SUPERADMIN') {
                        meta.role = 'PARTNER';
                        await supabaseAdmin.auth.admin.updateUserById(user_id, { user_metadata: meta });
                    }
                }
            }
        } catch (authErr) {
            console.warn('[SUPERADMIN] No se pudo actualizar el rol del usuario en auth.users', authErr.message);
        }

        await logAdminAction(req, 'create_partner', user_id, { company_name, type });
        res.status(201).json({ success: true, partner });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/create error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});


// ── GET /api/superadmin/partners/white-label-overview ─────────
router.get('/partners/white-label-overview', async (req, res) => {
    try {
        const { data, error } = await db
            .from('partners')
            .select('*')
            .eq('is_white_label', true)
            .order('reseller_package_active_count', { ascending: false });

        if (error) throw error;
        
        res.json({ success: true, agencies: data });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/white-label-overview error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/:id/assign-package ──────────
router.post('/partners/:id/assign-package', async (req, res) => {
    try {
        const { id } = req.params;
        const { package: pkg, expires_months } = req.body;
        
        if (!['package_10', 'package_30', 'package_50'].includes(pkg)) {
            return res.status(400).json({ error: 'Paquete inválido. Use package_10, package_30 o package_50.' });
        }

        const limits = { 'package_10': 10, 'package_30': 30, 'package_50': 50 };
        const limit = limits[pkg];

        let expiresAt = new Date();
        expiresAt.setMonth(expiresAt.getMonth() + (expires_months || 1));

        const { data, error } = await db
            .from('partners')
            .update({
                reseller_package: pkg,
                reseller_package_limit: limit,
                reseller_package_expires_at: expiresAt.toISOString(),
                is_white_label: true
            })
            .eq('id', id)
            .eq('type', 'reseller')
            .select()
            .single();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Partner no encontrado o no es tipo reseller' });

        await logAdminAction(req, 'assign_partner_package', null, { partnerId: id, package: pkg, expires_months });
        res.json({ success: true, partner: data });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/assign-package error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/:id/link-tenant ─────────────
router.post('/partners/:id/link-tenant', async (req, res) => {
    try {
        const { id } = req.params;
        const { tenant_id } = req.body;
        if (!tenant_id) return res.status(400).json({ error: 'tenant_id requerido' });

        // Get partner data
        const { data: partner, error: pError } = await db
            .from('partners')
            .select('reseller_package_limit, reseller_package_active_count, is_white_label, company_name, white_label_brand_name')
            .eq('id', id)
            .single();

        if (pError || !partner) throw new Error('Partner no encontrado');
        if (!partner.is_white_label) throw new Error('El partner no es una agencia White Label');

        // Assign to user
        const { error: userUpdateError } = await db
            .from('users')
            .update({ managed_by_partner_id: id })
            .eq('id', tenant_id);

        if (userUpdateError) throw userUpdateError;

        // Recount and check limit warning
        const { count } = await db
            .from('users')
            .select('id', { count: 'exact', head: true })
            .eq('managed_by_partner_id', id);
        
        const activeCount = count || 0;
        const limitReached = activeCount >= partner.reseller_package_limit;
        
        if (limitReached) {
            await db.from('lead_alerts').insert({
                tenant_id: 'superadmin',
                type: 'partner_limit_exceeded',
                message: `⚠️ "${partner.white_label_brand_name || partner.company_name}" superó su límite de ${partner.reseller_package_limit} licencias (tiene ${activeCount}). Considerar actualizar paquete.`,
            }).catch(() => {});
        }
        
        const { error: partnerUpdateError } = await db
            .from('partners')
            .update({ reseller_package_active_count: activeCount })
            .eq('id', id);

        if (partnerUpdateError) throw partnerUpdateError;

        await logAdminAction(req, 'link_tenant_to_partner', tenant_id, { partnerId: id });
        res.json({
            success: true,
            warning: limitReached ? 'El partner superó o alcanzó su límite de paquete con esta asignación.' : null,
            newCount: activeCount
        });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/link-tenant error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/partners/:id/create-payout ───────────
// Afiliados: cierra el último eslabón de la cadena de comisiones. Antes
// de esto no existía en ningún lado del código un INSERT a `payouts` --
// PATCH /api/partners/admin/payouts/:id/approve (routes/partners.js) ya
// existe y marca un payout YA CREADO como pagado, pero sin este endpoint
// no había forma de crear ese payout primero. Junta todas las comisiones
// 'approved' (ya pasaron la ventana de clearance) sin payout asignado
// todavía, las suma, crea la fila real de payout, y las linkea -- deja
// todo listo para que el dueño transfiera la plata afuera del sistema y
// recién ahí lo marque pagado con el endpoint que ya existía.
router.post('/partners/:id/create-payout', async (req, res) => {
    try {
        const { id } = req.params;

        const { data: partner, error: partnerErr } = await db
            .from('partners')
            .select('id, payout_method, payout_email, status')
            .eq('id', id)
            .maybeSingle();

        if (partnerErr) throw partnerErr;
        if (!partner) return res.status(404).json({ error: 'Partner no encontrado' });

        const { data: pendingCommissions, error: commErr } = await db
            .from('commissions')
            .select('id, commission_amount, currency')
            .eq('partner_id', id)
            .eq('status', 'approved')
            .is('payout_id', null);

        if (commErr) throw commErr;

        if (!pendingCommissions || pendingCommissions.length === 0) {
            return res.status(400).json({ error: 'Este partner no tiene comisiones aprobadas pendientes de pago.' });
        }

        const currency = pendingCommissions[0].currency || 'USD';
        const totalAmount = pendingCommissions.reduce((sum, c) => sum + parseFloat(c.commission_amount || 0), 0);

        const { data: payout, error: payoutErr } = await db
            .from('payouts')
            .insert({
                partner_id: id,
                amount: totalAmount,
                currency,
                payout_provider: partner.payout_method || 'manual',
                status: 'pending',
                notes: `Payout de ${pendingCommissions.length} comisión(es) creado desde SuperAdmin`,
            })
            .select()
            .single();

        if (payoutErr) throw payoutErr;

        const commissionIds = pendingCommissions.map(c => c.id);
        const { error: linkErr } = await db
            .from('commissions')
            .update({ payout_id: payout.id })
            .in('id', commissionIds);

        if (linkErr) throw linkErr;

        await logAdminAction(req, 'create_payout', id, {
            payoutId: payout.id, amount: totalAmount, currency, commissionCount: commissionIds.length
        });

        res.status(201).json({ success: true, payout, commissionCount: commissionIds.length });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/create-payout error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/purge-bots ───────────────────────────
router.post('/purge-bots', async (req, res) => {
    try {
        // Delete all bots with status 'disconnected' or 'error'
        const { data, error } = await db
            .from('whatsapp_sessions')
            .delete()
            .in('status', ['disconnected', 'error', 'OFFLINE']);

        if (error) throw error;
        
        await logAdminAction(req, 'purge_bots');
        res.json({ success: true, message: 'Bots inactivos/desconectados purgados exitosamente.' });
    } catch (e) {
        console.error('[SUPERADMIN] /purge-bots error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// --- WHITE LABEL MANAGEMENT ---
router.get('/white-label-partners', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('partners')
            .select(`
                id, user_id, status, is_white_label,
                white_label_brand_name, company_name,
                white_label_logo_url, logo_url,
                white_label_primary_color, white_label_brand_color, brand_color,
                white_label_secondary_color, custom_domain, white_label_support_email,
                users:users!managed_by_partner_id (count)
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;
        const normalized = data.map(normalizePartnerBranding);
        res.json(normalized);
    } catch (err) {
        console.error('[SuperAdmin] Get White Label Partners Error:', err.message);
        res.status(500).json({ error: 'Failed to fetch white label partners' });
    }
});

router.patch('/white-label-partners/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { is_white_label } = req.body;
        
        const { data, error } = await supabase
            .from('partners')
            .update({ is_white_label })
            .eq('id', id)
            .select()
            .single();

        if (error) throw error;
        await logAdminAction(req, 'toggle_white_label', null, { partnerId: id, is_white_label });
        res.json({ success: true, partner: data });
    } catch (err) {
        console.error('[SuperAdmin] Update White Label Partner Error:', err.message);
        res.status(500).json({ error: 'Failed to update white label status' });
    }
});

// ============================================
// CONNECTOR OVERVIEW
// ============================================
router.get('/connector-overview', async (req, res) => {
    try {
        // 1. Obtener todos los tenants
        const { data: tenants } = await db
            .from('users')
            .select('id, email, company_name, plan')
            .order('created_at', { ascending: false });

        // 2. Obtener bots activos -- whatsapp_sessions es la fuente real de
        // provider/status/updated_at (bots.provider y bots.updated_at no
        // existen en producción, ver CLAUDE.md secciones 37/58/75).
        const botsResult = await db
            .from('whatsapp_sessions')
            .select('tenant_id, provider, status, updated_at');
        if (botsResult.error) throw botsResult.error;
        const bots = botsResult.data;

        // 3. Obtener estados de connector_status si existe (sin .catch()
        // encadenado -- el query builder de supabase-js no es una Promise
        // real hasta que se resuelve, no tiene ese método; ver CLAUDE.md
        // secciones 37/58/75 para el mismo bug ya visto varias veces).
        const connectorsResult = await db
            .from('connector_status')
            .select('*');
        const connectors = connectorsResult.error ? [] : connectorsResult.data;

        // 3.5 Obtener permisos de tenant_channel_permissions
        const permissionsResult = await db
            .from('tenant_channel_permissions')
            .select('*');
        const permissions = permissionsResult.error ? [] : permissionsResult.data;

        // 4. Construir mapa por tenant
        const CHANNELS = [
            'whatsapp', 'meta', 'telegram', 'line',
            'kakao', 'qq', 'telnyx', 'webbot',
            '360dialog', 'manychat'
        ];
        // whatsapp_sessions.provider guarda 'baileys' para WhatsApp -- mismo
        // mapeo ya establecido en saas.js (/my-connectors), sección 37.
        const PROVIDER_TO_CHANNEL = { baileys: 'whatsapp' };
        // 'online' es el valor real que usa whatsapp_sessions.status para un
        // canal genuinamente conectado (Baileys, Zernio, TikTok, etc. -- ver
        // 18+ archivos del proyecto). El literal 'connected' solo lo puede
        // traer connector_status (tabla legacy); antes connected_count/
        // channel_totals solo comparaban contra 'connected' y por eso nunca
        // contaban un bot real conectado.
        const CONNECTED_STATUSES = ['online', 'connected'];

        const overview = (tenants || []).map(tenant => {
            const tenantBots = (bots || [])
                .filter(b => b.tenant_id === tenant.id);
            const tenantConnectors = (connectors || [])
                .filter(c => c.tenant_id === tenant.id);
            const tenantPermissions = (permissions || [])
                .filter(p => p.tenant_id === tenant.id);

            const channels = CHANNELS.reduce((acc, channel) => {
                const bot = tenantBots.find(b => (PROVIDER_TO_CHANNEL[b.provider] || b.provider) === channel);
                const conn = tenantConnectors.find(c => c.channel === channel);
                
                let status = 'not_configured';
                if (bot) status = bot.status || 'connected';
                if (conn) status = conn.status;

                const alwaysEnabled = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'].includes(channel);
                const perm = tenantPermissions.find(p => p.channel === channel);
                const is_enabled = alwaysEnabled ? true : (perm ? perm.is_enabled : false);

                acc[channel] = {
                    status,
                    last_activity: conn?.last_activity || bot?.updated_at || null,
                    messages_today: conn?.messages_today || 0,
                    error: conn?.error_message || null,
                    is_enabled
                };
                return acc;
            }, {});

            const connected_count = Object.values(channels)
                .filter(c => CONNECTED_STATUSES.includes(c.status)).length;

            return {
                tenant_id:       tenant.id,
                email:           tenant.email,
                company_name:    tenant.company_name,
                plan:            tenant.plan,
                channels,
                connected_count,
                total_channels:  CHANNELS.length
            };
        });

        res.json({ 
            overview,
            summary: {
                total_tenants: overview.length,
                channel_totals: CHANNELS.reduce((acc, ch) => {
                    acc[ch] = overview.filter(t =>
                        CONNECTED_STATUSES.includes(t.channels[ch]?.status)
                    ).length;
                    return acc;
                }, {})
            }
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// REASSIGN CHANNEL -- consolidación multi-canal al tenant "Dueño" (ver
// plan de rediseño enterprise del CRM, Fase 2). Reasigna una fila YA
// conectada de whatsapp_sessions (Instagram/Messenger/Telegram/etc.) de
// un tenant a otro sin rehacer el OAuth -- las credenciales encriptadas y
// el external_mapping_key quedan intactos, solo cambia tenant_id.
// ============================================
router.post('/reassign-channel', async (req, res) => {
    try {
        const { instanceId, toTenantId } = req.body;
        if (!instanceId || !toTenantId) {
            return res.status(400).json({ error: 'instanceId y toTenantId son requeridos' });
        }

        const { data: session, error: fetchErr } = await db
            .from('whatsapp_sessions')
            .select('instance_id, tenant_id, provider, company_name')
            .eq('instance_id', instanceId)
            .maybeSingle();
        if (fetchErr) throw fetchErr;
        if (!session) return res.status(404).json({ error: 'Instancia no encontrada' });

        const { data: toTenant, error: tenantErr } = await db
            .from('users').select('id, email').eq('id', toTenantId).maybeSingle();
        if (tenantErr) throw tenantErr;
        if (!toTenant) return res.status(404).json({ error: 'Tenant de destino no encontrado' });

        const fromTenantId = session.tenant_id;
        const { error: updateErr } = await db
            .from('whatsapp_sessions')
            .update({ tenant_id: toTenantId })
            .eq('instance_id', instanceId);
        if (updateErr) throw updateErr;

        console.log(`[SUPERADMIN] Canal ${instanceId} (${session.provider}) reasignado de tenant ${fromTenantId} a ${toTenantId} por ${req.tenant.email}`);
        await logAdminAction(req, 'reassign_channel', toTenantId, { instanceId, provider: session.provider, fromTenantId, toTenantId });
        res.json({ success: true, instanceId, provider: session.provider, fromTenantId, toTenantId });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// TOGGLE CHANNEL PERMISSION
// ============================================
router.post('/toggle-channel', async (req, res) => {
    try {
        const { tenant_id, channel, is_enabled } = req.body;
        
        // Verificar si ya existe el permiso
        const { data: existing } = await db
            .from('tenant_channel_permissions')
            .select('id')
            .eq('tenant_id', tenant_id)
            .eq('channel', channel)
            .single();

        let result;
        if (existing) {
            const { data, error } = await db
                .from('tenant_channel_permissions')
                .update({ is_enabled, updated_at: new Date() })
                .eq('id', existing.id)
                .select();
            if (error) throw error;
            result = data;
        } else {
            const { data, error } = await db
                .from('tenant_channel_permissions')
                .insert([{ tenant_id, channel, is_enabled }])
                .select();
            if (error) throw error;
            result = data;
        }

        await logAdminAction(req, 'toggle_channel', tenant_id, { channel, is_enabled });
        res.json({ success: true, permission: result[0] });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});
// ── DELETE /api/superadmin/partners/:id ───────────────────────
router.delete('/partners/:id', async (req, res) => {
    try {
        const partnerId = req.params.id;

        // 1. Unlink tenants (managed_by_partner_id = NULL)
        const { error: unlinkError } = await db
            .from('users')
            .update({ managed_by_partner_id: null })
            .eq('managed_by_partner_id', partnerId);
        if (unlinkError) throw unlinkError;

        // 2. Delete partner notifications (lead_alerts)
        const { data: partnerData } = await db.from('partners').select('user_id').eq('id', partnerId).single();
        if (partnerData) {
            await db.from('lead_alerts').delete().eq('user_id', partnerData.user_id);
        }

        // 3. Delete the partner row
        const { error: deleteError } = await db
            .from('partners')
            .delete()
            .eq('id', partnerId);
        if (deleteError) throw deleteError;

        await logAdminAction(req, 'delete_partner', { partnerId });
        res.json({ success: true, message: 'Partner eliminado y tenants desvinculados correctamente.' });
    } catch (e) {
        console.error('[SUPERADMIN] /partners/:id delete error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

router.get('/support-tickets', async (req, res) => {
    try {
        const { status, limit = 50 } = req.query;
        let query = db.from('support_tickets')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(Number(limit));

        if (status) query = query.eq('status', status);

        const { data: tickets, error: ticketError } = await query;
        if (ticketError) {
            // Fallback in case table doesn't exist yet (to prevent crashes)
            if (ticketError.message.includes('relation') || ticketError.message.includes('does not exist')) {
                return res.json({ tickets: [] });
            }
            return res.status(500).json({ error: ticketError.message });
        }

        if (!tickets || tickets.length === 0) {
            return res.json({ tickets: [] });
        }

        const tenantIds = [...new Set(tickets.map(t => t.tenant_id).filter(Boolean))];
        const { data: users } = await db
            .from('users')
            .select('id, email, company_name')
            .in('id', tenantIds);

        const usersMap = {};
        if (users) {
            users.forEach(u => {
                usersMap[u.id] = u;
            });
        }

        const ticketsWithUsers = tickets.map(t => ({
            ...t,
            users: usersMap[t.tenant_id] || { email: 'Desconocido', company_name: 'Desconocido' }
        }));

        res.json({ tickets: ticketsWithUsers });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/support-tickets/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;
        const { data, error } = await db.from('support_tickets')
            .update({ status, updated_at: new Date().toISOString() })
            .eq('id', id)
            .select()
            .single();
        if (error) return res.status(500).json({ error: safeError(error) });
        await logAdminAction(req, 'update_support_ticket', null, { ticketId: id, status });
        res.json({ ticket: data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// ============================================
// GLOBAL CONNECTORS CONFIG (SuperAdmin)
// ============================================

// GET /api/superadmin/global-connectors
router.get('/global-connectors', async (req, res) => {
    res.json({
        connectors: {
            telegram: {
                configured: !!process.env.TELEGRAM_BOT_TOKEN,
                vars: {
                    TELEGRAM_BOT_TOKEN: !!process.env.TELEGRAM_BOT_TOKEN,
                    TELEGRAM_WEBHOOK_SECRET: !!process.env.TELEGRAM_WEBHOOK_SECRET,
                }
            },
            line: {
                configured: !!(process.env.LINE_CHANNEL_ACCESS_TOKEN &&
                               process.env.LINE_CHANNEL_SECRET),
                vars: {
                    LINE_CHANNEL_ACCESS_TOKEN: !!process.env.LINE_CHANNEL_ACCESS_TOKEN,
                    LINE_CHANNEL_SECRET: !!process.env.LINE_CHANNEL_SECRET,
                    LINE_CHANNEL_ID: !!process.env.LINE_CHANNEL_ID,
                }
            },
            discord: {
                configured: !!(process.env.DISCORD_BOT_TOKEN &&
                               process.env.DISCORD_PUBLIC_KEY),
                vars: {
                    DISCORD_BOT_TOKEN: !!process.env.DISCORD_BOT_TOKEN,
                    DISCORD_PUBLIC_KEY: !!process.env.DISCORD_PUBLIC_KEY,
                    DISCORD_APPLICATION_ID: !!process.env.DISCORD_APPLICATION_ID,
                }
            },
            kakao: {
                configured: !!process.env.KAKAO_REST_API_KEY,
                vars: {
                    KAKAO_REST_API_KEY: !!process.env.KAKAO_REST_API_KEY,
                    KAKAO_WEBHOOK_SECRET: !!process.env.KAKAO_WEBHOOK_SECRET,
                    KAKAO_ADMIN_KEY: !!process.env.KAKAO_ADMIN_KEY,
                }
            },
            qq: {
                configured: !!process.env.QQ_BOT_TOKEN,
                vars: {
                    QQ_BOT_ID: !!process.env.QQ_BOT_ID,
                    QQ_BOT_TOKEN: !!process.env.QQ_BOT_TOKEN,
                    QQ_BOT_SECRET: !!process.env.QQ_BOT_SECRET,
                }
            },
            telnyx: {
                configured: !!process.env.TELNYX_API_KEY,
                vars: {
                    TELNYX_API_KEY: !!process.env.TELNYX_API_KEY,
                    TELNYX_PUBLIC_KEY: !!process.env.TELNYX_PUBLIC_KEY,
                    TELNYX_PHONE_NUMBER: !!process.env.TELNYX_PHONE_NUMBER,
                }
            },
            tiktok: {
                configured: false,
                comingSoon: true,
                vars: {
                    TIKTOK_CLIENT_KEY: !!process.env.TIKTOK_CLIENT_KEY,
                    TIKTOK_CLIENT_SECRET: !!process.env.TIKTOK_CLIENT_SECRET,
                }
            },
        }
    });
});

// POST /api/superadmin/global-connectors/telegram/register-webhook
router.post('/global-connectors/telegram/register-webhook', async (req, res) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    const baseUrl = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';

    if (!token) {
        return res.status(400).json({
            error: 'TELEGRAM_BOT_TOKEN no está configurado en Render'
        });
    }

    try {
        const axios = require('axios');
        const response = await axios.post(
            `https://api.telegram.org/bot${token}/setWebhook`,
            {
                url: `${baseUrl}/api/telegram/webhook`,
                secret_token: secret,
                allowed_updates: ['message', 'edited_message', 'callback_query'],
            }
        );

        if (response.data.ok) {
            await logAdminAction(req, 'register_telegram_webhook', null, { baseUrl });
            res.json({
                success: true,
                message: 'Webhook de Telegram registrado correctamente',
                result: response.data,
            });
        } else {
            res.status(400).json({ error: response.data.description });
        }
    } catch (e) {
        res.status(500).json({ error: isProd ? 'Error interno del servidor' : (e.response?.data?.description || e.message) });
    }
});

// GET /api/superadmin/global-connectors/telegram/verify
router.get('/global-connectors/telegram/verify', async (req, res) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return res.status(400).json({ error: 'Token no configurado en Render' });

    try {
        const axios = require('axios');
        const r = await axios.get(
            `https://api.telegram.org/bot${token}/getWebhookInfo`
        );
        res.json({ webhook: r.data.result });
    } catch (e) {
        res.status(500).json({ error: isProd ? 'Error interno del servidor' : (e.response?.data?.description || e.message) });
    }
});

// ── API Motor (Puentes Globales) -- gestión de API keys, Etapa 3 ──────
// Puentes Globales no tiene login en el dashboard (server-to-server puro,
// ver routes/engineApi.js) -- estas 3 rutas son la única forma real de
// generar/rotar/revocar sus claves, operadas por el equipo de ALEX IO.
// Hasta 2 claves ACTIVAS por tenant (mismo criterio ya documentado en
// sql/63_ENGINE_API_SCHEMA.sql): se crea la nueva, se deja viva la vieja
// un tiempo para que el caller rote sin downtime, y recién ahí se revoca.
const { generateApiKey } = require('../utils/engineApiKeyHelper');
const MAX_ACTIVE_ENGINE_KEYS_PER_TENANT = 2;

// POST /api/superadmin/engine-api-keys -- genera una clave real nueva.
// El valor en texto plano SOLO se devuelve en esta respuesta -- no se
// guarda en ningún lado, no se puede volver a mostrar después.
router.post('/engine-api-keys', async (req, res) => {
    const { tenantId, label } = req.body || {};
    if (!tenantId) return res.status(400).json({ error: 'tenantId requerido' });

    try {
        const { data: tenant } = await db.from('users').select('id').eq('id', tenantId).maybeSingle();
        if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

        const { count: activeCount, error: countErr } = await db
            .from('engine_api_keys')
            .select('id', { count: 'exact', head: true })
            .eq('tenant_id', tenantId)
            .eq('active', true);
        if (countErr) throw countErr;

        if ((activeCount || 0) >= MAX_ACTIVE_ENGINE_KEYS_PER_TENANT) {
            return res.status(409).json({
                error: `Este tenant ya tiene ${MAX_ACTIVE_ENGINE_KEYS_PER_TENANT} claves activas -- revocá una antes de generar otra.`,
                code: 'MAX_ACTIVE_KEYS_REACHED'
            });
        }

        const { plainKey, keyHash, keyPrefix } = generateApiKey();
        const { data: created, error } = await db.from('engine_api_keys').insert({
            tenant_id: tenantId, key_hash: keyHash, key_prefix: keyPrefix,
            label: label || null, active: true
        }).select('id, key_prefix, label, active, created_at').single();
        if (error) throw error;

        console.log(`🔑 [SUPERADMIN] Nueva API key del motor generada para tenant ${tenantId} por ${req.tenant.email}`);
        await logAdminAction(req, 'create_engine_api_key', tenantId, { key_id: created.id, label });

        // plainKey viaja UNA sola vez, acá -- nunca se vuelve a poder leer.
        res.status(201).json({ ...created, plain_key: plainKey });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// GET /api/superadmin/engine-api-keys/:tenantId -- lista las claves de un
// tenant (nunca el hash ni el valor en texto plano).
router.get('/engine-api-keys/:tenantId', async (req, res) => {
    try {
        const { data, error } = await db
            .from('engine_api_keys')
            .select('id, key_prefix, label, active, created_at, last_used_at')
            .eq('tenant_id', req.params.tenantId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ keys: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// PATCH /api/superadmin/engine-api-keys/:id -- revocar/reactivar.
router.patch('/engine-api-keys/:id', async (req, res) => {
    const { active } = req.body || {};
    if (typeof active !== 'boolean') return res.status(400).json({ error: 'active (boolean) requerido' });

    try {
        const { data: key, error: keyErr } = await db.from('engine_api_keys').select('id, tenant_id, active').eq('id', req.params.id).maybeSingle();
        if (keyErr) throw keyErr;
        if (!key) return res.status(404).json({ error: 'Clave no encontrada' });

        if (active && !key.active) {
            const { count: activeCount, error: countErr } = await db
                .from('engine_api_keys')
                .select('id', { count: 'exact', head: true })
                .eq('tenant_id', key.tenant_id)
                .eq('active', true);
            if (countErr) throw countErr;
            if ((activeCount || 0) >= MAX_ACTIVE_ENGINE_KEYS_PER_TENANT) {
                return res.status(409).json({
                    error: `Este tenant ya tiene ${MAX_ACTIVE_ENGINE_KEYS_PER_TENANT} claves activas -- revocá una antes de reactivar esta.`,
                    code: 'MAX_ACTIVE_KEYS_REACHED'
                });
            }
        }

        const { data: updated, error } = await db.from('engine_api_keys')
            .update({ active })
            .eq('id', req.params.id)
            .select('id, key_prefix, label, active')
            .single();
        if (error) throw error;

        console.log(`🔑 [SUPERADMIN] API key del motor ${req.params.id} -> active=${active} por ${req.tenant.email}`);
        await logAdminAction(req, 'toggle_engine_api_key', key.tenant_id, { key_id: req.params.id, active });

        res.json(updated);
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

module.exports = router;


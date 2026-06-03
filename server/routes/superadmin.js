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

module.exports = router;

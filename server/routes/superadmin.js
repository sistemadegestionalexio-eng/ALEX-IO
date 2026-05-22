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
const { supabase } = require('../services/supabaseClient');

// ── Guard ────────────────────────────────────────────────────
const requireSuperAdmin = (req, res, next) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }
    next();
};
router.use(requireSuperAdmin);

// ── GET /api/superadmin/tenants ──────────────────────────────
// Lista todos los usuarios/tenants con sus datos de plan y uso
router.get('/tenants', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('users')
            .select(`
                id, email, full_name, company_name, phone,
                plan, subscription_status, trial_ends_at,
                subscription_ends_at, monthly_message_limit,
                monthly_messages_used, created_at, last_login_at
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ tenants: data || [] });
    } catch (e) {
        console.error('[SUPERADMIN] /tenants error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── GET /api/superadmin/bots-health ─────────────────────────
// Estado de todos los bots de todos los tenants
router.get('/bots-health', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id, tenant_id, company_name, status, provider, updated_at')
            .order('updated_at', { ascending: false });

        if (error) throw error;

        // Normalizar status
        const bots = (data || []).map(b => ({
            instance_id: b.instance_id,
            tenant_id:   b.tenant_id,
            name:        b.company_name || b.instance_id,
            status:      (b.status || 'OFFLINE').toUpperCase(),
            provider:    b.provider || 'baileys',
            updated_at:  b.updated_at,
        }));

        res.json({ bots });
    } catch (e) {
        console.error('[SUPERADMIN] /bots-health error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── GET /api/superadmin/stats ────────────────────────────────
// Métricas globales del sistema
router.get('/stats', async (req, res) => {
    try {
        const [usersRes, botsRes, msgsRes] = await Promise.all([
            supabase.from('users').select('id, plan, subscription_status', { count: 'exact' }),
            supabase.from('whatsapp_sessions').select('status', { count: 'exact' }),
            supabase.from('messages')
                .select('id', { count: 'exact' })
                .gte('created_at', new Date(Date.now() - 86400000).toISOString()),
        ]);

        const users = usersRes.data || [];
        const bots  = botsRes.data  || [];

        const stats = {
            total_tenants:   users.length,
            paid_tenants:    users.filter(u => u.plan === 'pro' || u.plan === 'enterprise').length,
            at_risk:         users.filter(u => u.subscription_status === 'suspended' || u.subscription_status === 'expired').length,
            bots_online:     bots.filter(b => (b.status || '').toUpperCase() === 'ONLINE').length,
            bots_total:      bots.length,
            messages_today:  msgsRes.count || 0,
        };

        res.json({ stats });
    } catch (e) {
        console.error('[SUPERADMIN] /stats error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

// ── POST /api/superadmin/tenant-action ──────────────────────
// Acciones sobre un tenant: cambiar plan, suspender, reactivar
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

        const { error } = await supabase
            .from('users')
            .update(update)
            .eq('id', tenantId);

        if (error) throw error;

        console.log(`[SUPERADMIN] ${action} → tenant ${tenantId} → ${JSON.stringify(update)} by ${req.tenant.email}`);
        res.json({ success: true, action, tenantId, applied: update });

    } catch (e) {
        console.error('[SUPERADMIN] /tenant-action error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;

/**
 * server/routes/superadmin/overviewRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento. Dashboard general:
 * listado de tenants, salud de bots, stats, acciones puntuales sobre un
 * tenant, alertas del sistema, y purga de bots inactivos.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, PLAN_PRICES, logAdminAction, safeQuery } = require('./_shared');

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

module.exports = router;

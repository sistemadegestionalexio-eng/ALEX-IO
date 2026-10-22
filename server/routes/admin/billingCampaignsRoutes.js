// server/routes/admin/billingCampaignsRoutes.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- costos de IA agregados por tenant y moderación de
// campañas. Montado dentro de adminRoutes.js, que ya aplica
// authenticateTenant + requireRole('SUPERADMIN') + el chequeo de
// Supabase antes de delegar acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();
const { supabaseAdmin } = require('../../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ==========================================
// AI COSTS & CAMPAIGNS
// ==========================================

router.get('/ai-costs', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from('ai_costs')
            .select('tenant_id, provider, tokens, cost_usd, tenants(nombre, plan)');
        if (error) throw error;

        // Aggregate by tenant
        const aggregated = {};
        data.forEach(row => {
            const tId = row.tenant_id;
            if (!aggregated[tId]) {
                aggregated[tId] = {
                    tenant_id: tId,
                    nombre: row.tenants?.nombre || 'Desconocido',
                    plan: row.tenants?.plan || 'FREE',
                    provider: row.provider,
                    tokens: 0,
                    cost_usd: 0
                };
            }
            aggregated[tId].tokens += row.tokens || 0;
            aggregated[tId].cost_usd += parseFloat(row.cost_usd || 0);
        });

        res.json({ success: true, data: Object.values(aggregated) });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.get('/campaigns', async (req, res) => {
    try {
        const { data: campaigns, error: campaignsError } = await supabaseAdmin
            .from('campaigns')
            .select('*')
            .order('created_at', { ascending: false });
        if (campaignsError) throw campaignsError;

        // Fetch users to map names in memory
        const { data: users } = await supabaseAdmin
            .from('users')
            .select('id, full_name, company_name');

        const tenantMap = {};
        if (users) {
            users.forEach(u => {
                tenantMap[u.id] = u.full_name || u.company_name || 'Sin nombre';
            });
        }

        const data = (campaigns || []).map(c => ({
            ...c,
            tenants: c.tenant_id ? { nombre: tenantMap[c.tenant_id] || 'Sin nombre' } : null
        }));

        res.json({ success: true, data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/campaigns/:id', async (req, res) => {
    const { id } = req.params;
    const { status } = req.body; // 'approved' | 'blocked'
    try {
        const { data, error } = await supabaseAdmin
            .from('campaigns')
            .update({ status })
            .eq('id', id)
            .select();
        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

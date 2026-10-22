const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');

// GET /api/saas/partner-ai-costs
// El Partner ve costos de IA de todos sus clientes
router.get('/partner-ai-costs', async (req, res) => {
    const tenantId = req.tenant.id;
    const { period = 'month' } = req.query; // month | week | all

    // Verificar que este tenant ES un partner
    const { data: partner } = await supabase
        .from('partners')
        .select('id')
        .eq('user_id', tenantId)
        .single();

    if (!partner) {
        return res.status(403).json({ error: 'Solo los partners pueden ver estos datos' });
    }

    // Obtener todos los tenants gestionados por este partner
    const { data: managedTenants } = await supabase
        .from('users')
        .select('id, email, company_name')
        .eq('managed_by_partner_id', partner.id);

    if (!managedTenants?.length) {
        return res.json({ costs: [], total_usd: 0 });
    }

    const tenantIds = managedTenants.map(t => t.id);

    // Fecha de inicio según el período
    const since = new Date();
    if (period === 'month') since.setDate(1);
    if (period === 'week')  since.setDate(since.getDate() - 7);
    if (period === 'all')   since.setFullYear(2020);

    // Obtener costos de IA por tenant
    const { data: costs } = await supabase
        .from('ai_usage_logs')
        .select('tenant_id, cost_usd, tokens_in, tokens_out, provider, model, created_at')
        .in('tenant_id', tenantIds)
        .gte('created_at', since.toISOString());

    // Agrupar por tenant
    const costsByTenant = {};
    managedTenants.forEach(t => {
        costsByTenant[t.id] = {
            tenant_id:    t.id,
            company_name: t.company_name || t.email,
            cost_usd:     0,
            tokens_total: 0,
            messages:     0,
        };
    });

    (costs || []).forEach(log => {
        if (costsByTenant[log.tenant_id]) {
            costsByTenant[log.tenant_id].cost_usd     += log.cost_usd || 0;
            costsByTenant[log.tenant_id].tokens_total += (log.tokens_in || 0) + (log.tokens_out || 0);
            costsByTenant[log.tenant_id].messages     += 1;
        }
    });

    const result = Object.values(costsByTenant)
        .sort((a, b) => b.cost_usd - a.cost_usd); // ordenar por mayor gasto

    const totalUsd = result.reduce((sum, t) => sum + t.cost_usd, 0);

    res.json({
        period,
        costs: result,
        total_usd: Math.round(totalUsd * 10000) / 10000, // 4 decimales
        tenant_count: result.length,
    });
});

module.exports = router;

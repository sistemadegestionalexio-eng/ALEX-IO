/**
 * server/routes/superadmin/accountsRoutes.js
 *
 * ARM-Cuenta (Account Relationship Management) -- segunda mitad de "ARM"
 * del roadmap, DISTINTA de ARM-Agente (botsRoutes.js/agentActionLog --
 * esa es auditoría de agentes de IA, esta es gestión de cuentas clave de
 * ventas B2B, sin ninguna relación con IA). Ver
 * server/sql/81_ARM_ACCOUNT_MANAGEMENT.sql para el esquema completo.
 *
 * Mismo criterio que botsRoutes.js: operación interna de SuperAdmin,
 * nunca expuesta al tenant.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, logAdminAction } = require('./_shared');

// GET /tenants/:tenantId/bots/reset-all vive en botsRoutes.js -- acá solo
// ARM-Cuenta, bajo /accounts.

// GET /accounts?churn_risk=high&tier=key_account
router.get('/accounts', async (req, res) => {
    try {
        let query = db.from('strategic_accounts').select('*').order('renewal_date', { ascending: true, nullsFirst: false });
        if (req.query.churn_risk) query = query.eq('churn_risk', req.query.churn_risk);
        if (req.query.tier) query = query.eq('account_tier', req.query.tier);

        const { data: accounts, error } = await query;
        if (error) throw error;

        // Enriquecer con nombre/email real del tenant (misma tabla que
        // overviewRoutes.js usa para listar clientes).
        const tenantIds = (accounts || []).map(a => a.tenant_id);
        let tenantsById = {};
        if (tenantIds.length > 0) {
            const { data: users } = await db.from('users').select('id, email, full_name, company_name').in('id', tenantIds);
            tenantsById = Object.fromEntries((users || []).map(u => [u.id, u]));
        }

        const enriched = (accounts || []).map(a => ({
            ...a,
            tenant_email: tenantsById[a.tenant_id]?.email || null,
            tenant_name: tenantsById[a.tenant_id]?.full_name || tenantsById[a.tenant_id]?.company_name || null
        }));

        res.json({ accounts: enriched });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// POST /accounts -- crea un registro de cuenta estratégica para un tenant.
router.post('/accounts', async (req, res) => {
    const { tenant_id, account_tier, key_contacts, renewal_date, churn_risk, churn_risk_notes, growth_plan, assigned_owner } = req.body;
    if (!tenant_id) return res.status(400).json({ error: 'tenant_id requerido' });

    try {
        const { data: existing } = await db.from('strategic_accounts').select('id').eq('tenant_id', tenant_id).maybeSingle();
        if (existing) return res.status(409).json({ error: 'Este tenant ya tiene una cuenta estratégica registrada', accountId: existing.id });

        const { data, error } = await db.from('strategic_accounts').insert({
            tenant_id,
            account_tier: account_tier || 'standard',
            key_contacts: key_contacts || [],
            renewal_date: renewal_date || null,
            churn_risk: churn_risk || 'low',
            churn_risk_notes: churn_risk_notes || null,
            growth_plan: growth_plan || null,
            assigned_owner: assigned_owner || null
        }).select().single();
        if (error) throw error;

        await logAdminAction(req, 'strategic_account_created', tenant_id, { accountId: data.id });
        res.json({ success: true, account: data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// PATCH /accounts/:id -- actualiza cualquier campo editable.
router.patch('/accounts/:id', async (req, res) => {
    const { id } = req.params;
    const EDITABLE = ['account_tier', 'key_contacts', 'renewal_date', 'churn_risk', 'churn_risk_notes', 'growth_plan', 'assigned_owner', 'status'];
    const updates = {};
    for (const key of EDITABLE) {
        if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Nada para actualizar' });
    updates.updated_at = new Date().toISOString();

    try {
        const { data, error } = await db.from('strategic_accounts').update(updates).eq('id', id).select().single();
        if (error) throw error;
        await logAdminAction(req, 'strategic_account_updated', data?.tenant_id || null, { accountId: id, updates });
        res.json({ success: true, account: data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// DELETE /accounts/:id
router.delete('/accounts/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const { data: existing } = await db.from('strategic_accounts').select('tenant_id').eq('id', id).maybeSingle();
        const { error } = await db.from('strategic_accounts').delete().eq('id', id);
        if (error) throw error;
        await logAdminAction(req, 'strategic_account_deleted', existing?.tenant_id || null, { accountId: id });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// GET /accounts/:id/notes -- timeline, más nuevo primero.
router.get('/accounts/:id/notes', async (req, res) => {
    try {
        const { data, error } = await db.from('strategic_account_notes').select('*').eq('account_id', req.params.id).order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ notes: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// POST /accounts/:id/notes
router.post('/accounts/:id/notes', async (req, res) => {
    const { note } = req.body;
    if (!note || !String(note).trim()) return res.status(400).json({ error: 'note requerido' });

    try {
        const { data, error } = await db.from('strategic_account_notes').insert({
            account_id: req.params.id,
            note: String(note).trim(),
            created_by: req.tenant?.email || null
        }).select().single();
        if (error) throw error;
        await logAdminAction(req, 'strategic_account_note_added', null, { accountId: req.params.id });
        res.json({ success: true, note: data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

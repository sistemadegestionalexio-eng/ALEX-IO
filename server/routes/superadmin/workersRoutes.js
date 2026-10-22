/**
 * server/routes/superadmin/workersRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento. CRUD de workers de
 * Render/DigitalOcean + mover un tenant entre workers.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, logAdminAction } = require('./_shared');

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

module.exports = router;

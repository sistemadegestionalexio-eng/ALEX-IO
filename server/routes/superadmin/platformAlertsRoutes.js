/**
 * server/routes/superadmin/platformAlertsRoutes.js
 *
 * 18 nov 2026 (A18, verdict del dueño): backlog real para reconciliar a
 * mano los fallos que raise_platform_alert() registra -- ver
 * utils/platformAlerts.js y sql/85_PLATFORM_ALERTS.sql. Sin esto, la
 * tabla sería un sumidero de escritura más (mismo problema que
 * error_logs antes de hoy): nada la lee de vuelta.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, logAdminAction } = require('./_shared');

// GET /api/superadmin/platform-alerts?resolved=false -- lista, no resueltas primero
router.get('/platform-alerts', async (req, res) => {
    try {
        const resolvedParam = req.query.resolved;
        let query = db.from('platform_alerts').select('*').order('created_at', { ascending: false }).limit(200);
        if (resolvedParam === 'false') query = query.is('resolved_at', null);
        if (resolvedParam === 'true') query = query.not('resolved_at', 'is', null);

        const { data, error } = await query;
        if (error) throw error;
        res.json({ alerts: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// POST /api/superadmin/platform-alerts/:id/resolve -- marca reconciliada a mano
router.post('/platform-alerts/:id/resolve', async (req, res) => {
    try {
        const { error } = await db.from('platform_alerts')
            .update({ resolved_at: new Date().toISOString(), resolved_by: req.tenant.email })
            .eq('id', req.params.id)
            .is('resolved_at', null); // guard: no pisar una resolución previa
        if (error) throw error;
        await logAdminAction(req, 'resolve_platform_alert', null, { alertId: req.params.id });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

module.exports = router;

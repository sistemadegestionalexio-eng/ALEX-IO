/**
 * server/routes/saas/agentActionsRoutes.js
 *
 * ARM-Agente -- el dashboard que el TENANT ve de lo que sus agentes de
 * IA hicieron en su nombre (ver 80_AGENT_ACTION_LOG.sql y
 * server/utils/agentActionLog.js para el resto del diseño). Mismo
 * mount/auth que el resto de routes/saas.js (app.use('/api/saas',
 * authenticateTenant, tenantLimiter, saasRouter) en index.js) -- req.tenant
 * ya viene poblado acá, mismo patrón que channelOverviewRoutes.js.
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');

const isDev = process.env.NODE_ENV !== 'production';
function safeError(error) {
    return isDev ? (error && error.message) : 'Error interno del servidor';
}

// GET /api/saas/agent-actions?agent=seguimiento&status=failed&limit=50&before=<ISO>
router.get('/agent-actions', async (req, res) => {
    const tenantId = req.tenant.id;
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);

        let query = supabase
            .from('agent_action_log')
            .select('id, agent_name, action_type, target, summary, status, metadata, created_at')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false })
            .limit(limit);

        if (req.query.agent) query = query.eq('agent_name', req.query.agent);
        if (req.query.status) query = query.eq('status', req.query.status);
        if (req.query.before) query = query.lt('created_at', req.query.before);

        const { data, error } = await query;
        if (error) throw error;

        res.json({ actions: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

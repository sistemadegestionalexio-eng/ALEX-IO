/**
 * server/routes/promptRefinementDashboard.js
 *
 * Ruta autenticada (JWT, ver authenticateTenant en index.js) para que el
 * dueño controle Fase B (sugerencias de refinamiento de prompt basadas en
 * conversaciones reales, CLAUDE.md sección 52/53) desde ConfigTab.jsx.
 *
 * A diferencia de followupDashboard.js, esto es per-BOT, no per-tenant
 * (`bot_configs.prompt_refinement_enabled`, no `business_settings`) y sin
 * `hasAddon()` -- es una feature del core, sin gating de plan ni de
 * compra (decisión explícita del dueño, ver plan de Fase B).
 */

const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { resolvePromptRefinementById } = require('../services/promptRefinementService');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => isProd ? fallback : (e.message || fallback);

/** Mismo chequeo de pertenencia que PUT /api/saas/bots/:id -- 404 genérico si no es del tenant. */
async function assertOwnsBot(instanceId, tenantId) {
    const { data } = await db()
        .from('whatsapp_sessions')
        .select('instance_id')
        .eq('instance_id', instanceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    return !!data;
}

// GET /api/saas/prompt-refinement/:instanceId/status
router.get('/:instanceId/status', async (req, res) => {
    try {
        const { instanceId } = req.params;
        const tenantId = req.tenant.id;
        if (!(await assertOwnsBot(instanceId, tenantId))) return res.status(404).json({ error: 'Bot no encontrado' });

        const { data: bot, error: botErr } = await db()
            .from('bot_configs')
            .select('prompt_refinement_enabled')
            .eq('instance_id', instanceId)
            .maybeSingle();
        if (botErr) throw botErr;

        const { data: pending, error: qErr } = await db()
            .from('prompt_refinement_queue')
            .select('id, current_prompt, suggested_prompt, rationale, confidence, sample_size, created_at, expires_at')
            .eq('instance_id', instanceId)
            .eq('status', 'pending')
            .maybeSingle();
        if (qErr) throw qErr;

        res.json({ enabled: bot?.prompt_refinement_enabled || false, pending: pending || null });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/prompt-refinement/:instanceId/toggle  { enabled: boolean }
router.post('/:instanceId/toggle', async (req, res) => {
    try {
        const { instanceId } = req.params;
        const tenantId = req.tenant.id;
        if (!(await assertOwnsBot(instanceId, tenantId))) return res.status(404).json({ error: 'Bot no encontrado' });

        const enabled = !!req.body?.enabled;
        const { error } = await db()
            .from('bot_configs')
            .update({ prompt_refinement_enabled: enabled })
            .eq('instance_id', instanceId);
        if (error) throw error;

        res.json({ success: true, enabled });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// GET /api/saas/prompt-refinement/:instanceId/queue -- historial, no solo pending
router.get('/:instanceId/queue', async (req, res) => {
    try {
        const { instanceId } = req.params;
        const tenantId = req.tenant.id;
        if (!(await assertOwnsBot(instanceId, tenantId))) return res.status(404).json({ error: 'Bot no encontrado' });

        const { data, error } = await db()
            .from('prompt_refinement_queue')
            .select('id, current_prompt, suggested_prompt, rationale, confidence, sample_size, status, created_at, expires_at, resolved_at')
            .eq('instance_id', instanceId)
            .order('created_at', { ascending: false })
            .limit(20);
        if (error) throw error;

        res.json({ queue: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/prompt-refinement/queue/:id/approve
router.post('/queue/:id/approve', async (req, res) => {
    await resolveFromDashboard(req, res, 'approve');
});

// POST /api/saas/prompt-refinement/queue/:id/reject
router.post('/queue/:id/reject', async (req, res) => {
    await resolveFromDashboard(req, res, 'reject');
});

async function resolveFromDashboard(req, res, action) {
    try {
        const result = await resolvePromptRefinementById(req.params.id, action, { expectedTenantId: req.tenant.id });

        if (result.code === 'not_found') return res.status(404).json({ error: 'Sugerencia no encontrada' });
        if (result.code === 'apply_failed') return res.status(502).json({ error: `No se pudo aplicar: ${result.reason || 'motivo desconocido'}` });
        if (result.code === 'stale') return res.status(409).json({ error: 'El prompt del bot cambió desde que se generó esta sugerencia -- no se aplicó nada', code: 'stale' });

        res.json({ success: result.ok, code: result.code, suggestedPrompt: result.suggestedPrompt });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
}

module.exports = router;

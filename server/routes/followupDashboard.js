/**
 * server/routes/followupDashboard.js
 *
 * Ruta autenticada (JWT, ver authenticateTenant en index.js) para que el
 * dueño vea y controle el agente de seguimiento desde el dashboard --
 * antes de esto solo existía el flujo por email (followupApproval.js),
 * sin ninguna pantalla. Montada en /api/saas/followup dentro del CRM
 * (CrmProTab.jsx), que es donde el dueño pidió verlo: "vamos hacer... dentro
 * del CRM... ahí se ven todos los canales".
 *
 * Gateado como el upsell pago que ya se decidió que es (CLAUDE.md sección
 * 11: Starter +$19/mes, Pro +$39/mes, Enterprise incluido gratis) -- ver
 * `hasPurchasedAddon()`. `followup_agent_enabled` (¿está prendido ahora?)
 * y `followup_agent_purchased` (¿tiene derecho a usarlo?) son columnas
 * separadas a propósito: comprar el addon no lo prende solo, y perder el
 * addon no debería borrar la preferencia de encendido silenciosamente.
 */

const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { resolveApprovalById } = require('../services/followUpAgentService');
const { hasAddon } = require('../services/addonAccess');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => isProd ? fallback : (e.message || fallback);

const LOCKED_MESSAGE = 'El Agente de Seguimiento es un addon pago. Contactá a soporte para activarlo en tu plan.';
const hasPurchasedAddon = (req) => hasAddon(req, 'followup_agent_purchased');

// GET /api/saas/followup/status
router.get('/status', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const purchased = await hasPurchasedAddon(req);

        const { data, error } = await db()
            .from('business_settings')
            .select('followup_agent_enabled, followup_agent_prompt')
            .eq('tenant_id', tenantId)
            .maybeSingle();

        if (error) throw error;
        res.json({
            purchased,
            enabled: purchased && (data?.followup_agent_enabled || false),
            prompt: data?.followup_agent_prompt || ''
        });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/followup/settings  { prompt: string }
// 15 julio 2026: instrucciones de tono/estilo personalizables para los
// mensajes que redacta el agente (ver draftFollowUpMessage en
// followUpAgentService.js) -- se agregan ENCIMA de las reglas de formato
// fijas (largo máximo, no inventar datos), nunca las reemplazan.
router.post('/settings', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const prompt = String(req.body?.prompt || '').slice(0, 2000);

        const { error } = await db()
            .from('business_settings')
            .upsert({ tenant_id: tenantId, followup_agent_prompt: prompt || null }, { onConflict: 'tenant_id' });

        if (error) throw error;
        res.json({ success: true, prompt });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/followup/toggle  { enabled: boolean }
router.post('/toggle', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const enabled = !!req.body?.enabled;

        const { error } = await db()
            .from('business_settings')
            .upsert({ tenant_id: tenantId, followup_agent_enabled: enabled }, { onConflict: 'tenant_id' });

        if (error) throw error;
        res.json({ success: true, enabled });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// GET /api/saas/followup/queue?status=pending
router.get('/queue', async (req, res) => {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const tenantId = req.tenant.id;
        const status = req.query.status || 'pending';

        const { data, error } = await db()
            .from('followup_approval_queue')
            .select('id, item_type, phone, draft_message, template_name, status, created_at, expires_at, resolved_at, leads(name)')
            .eq('tenant_id', tenantId)
            .eq('status', status)
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) throw error;
        res.json({ queue: data || [] });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/followup/queue/:id/approve
router.post('/queue/:id/approve', async (req, res) => {
    await resolveFromDashboard(req, res, 'approve');
});

// POST /api/saas/followup/queue/:id/reject
router.post('/queue/:id/reject', async (req, res) => {
    await resolveFromDashboard(req, res, 'reject');
});

async function resolveFromDashboard(req, res, action) {
    try {
        if (!(await hasPurchasedAddon(req))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        const result = await resolveApprovalById(req.params.id, action, { expectedTenantId: req.tenant.id });

        if (result.code === 'not_found') return res.status(404).json({ error: 'Pedido no encontrado' });
        if (result.code === 'send_failed') return res.status(502).json({ error: `No se pudo enviar: ${result.reason || 'motivo desconocido'}` });

        res.json({ success: result.ok, code: result.code });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
}

module.exports = router;

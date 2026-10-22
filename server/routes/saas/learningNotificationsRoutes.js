/**
 * server/routes/saas/learningNotificationsRoutes.js
 * Extraído de routes/saas.js (refactor de estructura, task de archivos
 * monolíticos -- CLAUDE.md, lote verde). Cero cambio de comportamiento.
 *
 * `verifyInstanceOwnership` acá es el mismo helper duplicado que venía
 * dentro de routes/saas.js original (línea ~404) -- se mantuvo duplicado
 * a propósito en este refactor PURO (no se reemplazó por
 * `services/whatsapp/instanceOwnership.js`, que tiene la misma query,
 * para no introducir ninguna diferencia de comportamiento sin
 * verificarla explícitamente -- unificarlas queda anotado como mejora
 * futura, fuera de este alcance). Su copia hermana, en
 * `knowledgeBaseLegacyRoutes.js`, se borró el 22 oct 2026 por ser código
 * muerto confirmado (ver routes/saas.js).
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const notificationService = require('../../services/notificationService');

// SECURITY FIX (ISSUE-007): Never expose internal error details in production
const isDev = process.env.NODE_ENV !== 'production';
const safeError = (err) => isDev ? err.message : 'Error interno del servidor';

// Helper to verify bot instance ownership for tenant isolation
async function verifyInstanceOwnership(instanceId, tenantId) {
    const { data, error } = await supabase
        .from('whatsapp_sessions')
        .select('instance_id')
        .eq('instance_id', instanceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    if (error || !data) return false;
    return true;
}

// "ALEX IO aprende de las respuestas de los clientes" -- insights del
// aprendizaje continuo para el dashboard del dueño.
router.get('/bots/:instanceId/learning-insights', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { instanceId } = req.params;

        if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const { data: patterns, error: patternsErr } = await supabase
            .from('learned_patterns')
            .select('id, pattern_type, description, sample_count, success_rate, context_type, example_bot_message, example_customer_reaction, updated_at')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .eq('is_active', true)
            .order('success_rate', { ascending: false });

        if (patternsErr) return res.status(500).json({ error: safeError(patternsErr) });

        const since = new Date(Date.now() - 7 * 86400000).toISOString();
        const { data: outcomes, error: outcomesErr } = await supabase
            .from('response_outcomes')
            .select('outcome')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .gte('created_at', since);

        if (outcomesErr) return res.status(500).json({ error: safeError(outcomesErr) });

        const outcomeCounts = {};
        for (const row of outcomes || []) {
            outcomeCounts[row.outcome] = (outcomeCounts[row.outcome] || 0) + 1;
        }

        res.json({
            success: true,
            patterns: patterns || [],
            outcomeCounts,
            totalOutcomesLast7Days: (outcomes || []).length
        });
    } catch (err) {
        console.error('[learning-insights] Error:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

router.get('/bots/:instanceId/response-outcomes', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { instanceId } = req.params;
        const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));

        if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const since = new Date(Date.now() - days * 86400000).toISOString();
        const { data, error } = await supabase
            .from('response_outcomes')
            .select('outcome, outcome_score, signals, context_type, bot_message_summary, customer_reaction_summary, response_time_seconds, created_at')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(200);

        if (error) return res.status(500).json({ error: safeError(error) });

        res.json({ success: true, outcomes: data || [] });
    } catch (err) {
        console.error('[response-outcomes] Error:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// --- DESCARTAR UN PATRÓN APRENDIDO (1 sep 2026) ---
// El aprendizaje continuo (patternLearningService.js) aplica patrones
// sintetizados por IA directo al prompt en vivo, sin ningún paso de
// aprobación -- esto es la única forma de sacar uno que salió mal, sin
// tener que esperar a que 10 patrones mejores lo desplacen por desgaste.
router.patch('/learned-patterns/:id', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { id } = req.params;

        const { data, error } = await supabase
            .from('learned_patterns')
            .update({ is_active: false })
            .eq('id', id)
            .eq('tenant_id', tenantId) // nunca dejar desactivar un patrón de otro tenant
            .select('id')
            .maybeSingle();

        if (error) return res.status(500).json({ error: safeError(error) });
        if (!data) return res.status(404).json({ error: 'Patrón no encontrado' });

        res.json({ success: true });
    } catch (err) {
        console.error('[learned-patterns] Error:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// --- CAMPANA DE NOTIFICACIONES (1 sep 2026) ---
// Genérica desde el día uno -- 3 productores reales ya cableados:
// aprendizaje continuo, resumen diario de seguimiento, campañas
// finalizadas (ver notificationService.js).
router.get('/notifications', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const [notifications, unreadCount] = await Promise.all([
            notificationService.listNotifications(tenantId),
            notificationService.getUnreadCount(tenantId)
        ]);
        res.json({ success: true, notifications, unreadCount });
    } catch (err) {
        console.error('[notifications] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/notifications/:id/read', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        await notificationService.markAsRead(tenantId, req.params.id);
        res.json({ success: true });
    } catch (err) {
        console.error('[notifications/read] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/notifications/read-all', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        await notificationService.markAllAsRead(tenantId);
        res.json({ success: true });
    } catch (err) {
        console.error('[notifications/read-all] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

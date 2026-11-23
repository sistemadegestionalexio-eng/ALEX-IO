/**
 * server/utils/agentActionLog.js
 *
 * ARM-Agente -- registra una acción real que un agente de IA propio
 * (Seguimiento, Dialer, Soporte) tomó EN NOMBRE de un tenant, para que
 * ese tenant la vea en su propio dashboard (ver
 * server/routes/saas/agentActionsRoutes.js). Ver 80_AGENT_ACTION_LOG.sql
 * para el esquema completo y el porqué de cada decisión.
 *
 * Best-effort a propósito, mismo criterio que notifyError() en
 * tenantIsolation.js -- nunca debe tirar abajo el flujo real (enviar el
 * WhatsApp, registrar la venta) solo porque el log de auditoría falló.
 */
const { supabase, supabaseAdmin } = require('../services/supabaseClient');

const db = () => supabaseAdmin || supabase;

// 18 nov 2026 (A19): el catch de abajo nunca podía correr -- .insert()
// de Supabase resuelve con {error}, no rechaza la promesa, ante un error
// de Postgrest. Este log es el que un TENANT ve como prueba de lo que un
// agente de IA hizo en su nombre -- que falle en silencio es peor que no
// tenerlo, el tenant cree que tiene trazabilidad real. Se sigue sin
// tirar a propósito (mismo criterio ya documentado arriba: nunca debe
// tirar abajo el flujo real), pero ahora el error SÍ se detecta y se
// loguea con detalle completo.
async function logAgentAction({ tenantId, agentName, actionType, target, summary, status, metadata }) {
    if (!tenantId || !agentName || !actionType) return;
    try {
        const { error } = await db().from('agent_action_log').insert({
            tenant_id: tenantId,
            agent_name: agentName,
            action_type: actionType,
            target: target ? String(target).slice(0, 200) : null,
            summary: summary ? String(summary).slice(0, 500) : null,
            status: status || 'success',
            metadata: metadata || {}
        });
        if (error) throw error;
    } catch (e) {
        console.warn('[AgentActionLog] No se pudo registrar la acción (¿falta correr 80_AGENT_ACTION_LOG.sql?):', {
            message: e?.message, code: e?.code, details: e?.details, hint: e?.hint,
            tenantId, agentName, actionType
        });
    }
}

module.exports = { logAgentAction };

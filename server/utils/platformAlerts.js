// server/utils/platformAlerts.js
// 18 nov 2026 (A18, tanda 1 -- verdict del dueño): helper genérico para
// los fallos que no se pueden dejar solo en un console.error -- "el
// cliente pagó y el sistema no lo sabe" es el peor caso, pero el patrón
// sirve para cualquier escritura crítica cuyo fallo necesite que un
// humano se entere y reconcilie a mano, no solo que quede en un log que
// nadie mira activamente.
//
// Dos canales, ninguno bloqueante:
//   1. sendAlert() (alertService.js) -- webhook inmediato (Discord/Slack
//      si ALERT_WEBHOOK_URL está configurado), para que alguien lo vea
//      YA.
//   2. platform_alerts (sql/85_PLATFORM_ALERTS.sql) -- backlog
//      persistente para reconciliar a mano, con resolved_at/resolved_by
//      (ver routes/superadmin/platformAlertsRoutes.js para listar/
//      resolver).
//
// Nunca tira -- una alerta que falla no puede tumbar la acción real que
// la disparó (mismo criterio que notifyError() en tenantIsolation.js).
const { sendAlert } = require('../services/alertService');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');

const db = () => supabaseAdmin || supabase;

/**
 * @param {string} kind - identificador corto y estable del tipo de alerta
 *   (ej. 'credits_not_applied', 'plan_config_write_failed') -- se usa
 *   para filtrar/agrupar en el panel, no es texto libre.
 * @param {string} message - mensaje humano, con contexto suficiente para
 *   reconciliar sin tener que ir a leer el código.
 * @param {string|null} [tenantId] - null para alertas globales (no
 *   pertenecen a un tenant puntual, ej. config de planes).
 * @param {object} [metadata] - detalle estructurado adicional (ids,
 *   montos, el error de Postgrest original, etc.).
 */
async function raise_platform_alert(kind, message, tenantId = null, metadata = {}) {
    try {
        await sendAlert(kind, message, 'CRITICAL', { tenant_id: tenantId || 'global', ...metadata });
    } catch (e) {
        console.error('[PlatformAlert] sendAlert falló:', e.message);
    }

    const client = db();
    if (!client) return;

    try {
        const { error } = await client.from('platform_alerts').insert({
            kind,
            message,
            tenant_id: tenantId,
            metadata,
            created_at: new Date().toISOString()
        });
        if (error) {
            console.error('[PlatformAlert] No se pudo persistir la alerta en platform_alerts:', {
                message: error.message, code: error.code, details: error.details, hint: error.hint,
                kind, tenantId
            });
        }
    } catch (e) {
        console.error('[PlatformAlert] Excepción inesperada guardando la alerta:', e.message);
    }
}

module.exports = { raise_platform_alert };

/**
 * server/services/dialerReconciliationService.js
 *
 * 17 nov 2026 (CP6): una fila de dialer_call_log puede quedar en
 * 'initiated' para siempre -- el idempotency check de
 * dialerQueueService.js trata 'initiated' como "no reprocesar" (correcto:
 * la llamada real pudo haber salido), pero nada cerraba el registro si el
 * flujo se corta entre que Telnyx acepta la llamada y que
 * dialerConversationRelayService.js recibe un evento posterior -- mismo
 * síntoma ya documentado una vez en outboundDialerService.js (comentario
 * del 1 nov 2026) y nunca resuelto con un cierre automático.
 *
 * Esto NO es un fix de reintento ni adivina el resultado real -- sería
 * inventar un dato (pudo haber salido). Es reconciliación por tiempo:
 * 'initiated' con más de STALE_MINUTES sin avanzar pasa a 'unknown' con
 * motivo, y se avisa al dueño para que lo revise con el proveedor.
 *
 * Mismo patrón de polling + lock de Redis que noShowService.js.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { createNotification } = require('./notificationService');

// Margen antes de dar una llamada por "sin resultado" -- una llamada real
// (contestador, IVR, conversación larga) puede tardar varios minutos;
// 15 min ya es generoso para cualquier escenario real de voz.
const STALE_MINUTES = 15;

async function reconcileStaleInitiatedCalls() {
    return withLock(redis, 'dialer_reconciliation_processor', 250, async () => {
        const cutoff = new Date(Date.now() - STALE_MINUTES * 60 * 1000).toISOString();
        const client = supabaseAdmin || supabase;

        const { data: candidates, error } = await client
            .from('dialer_call_log')
            .select('id, tenant_id, phone, call_control_id, created_at')
            .eq('status', 'initiated')
            .lt('created_at', cutoff)
            .limit(200);

        if (error) {
            console.error('[DialerReconciliation] Failed to query stale calls:', error.message);
            return;
        }
        if (!candidates || candidates.length === 0) return;

        const ids = candidates.map(c => c.id);
        const { error: updateError } = await client
            .from('dialer_call_log')
            .update({
                status: 'unknown',
                outcome: {
                    type: 'unknown',
                    reason: `Sin resultado a los ${STALE_MINUTES} min de iniciada -- revisar con el proveedor si la llamada salió.`
                }
            })
            .in('id', ids)
            // Defensa: si el resultado real llegó justo entre el select y
            // este update, no lo pisa -- solo cierra las que SIGUEN en
            // 'initiated' en este mismo instante.
            .eq('status', 'initiated');

        if (updateError) {
            console.error('[DialerReconciliation] Failed to mark unknown:', updateError.message);
            return;
        }

        console.log(`[DialerReconciliation] Marked ${ids.length} stale call(s) as unknown`);

        // Una alerta por tenant (agrupada), no una por llamada -- mismo
        // criterio que el resumen de campaña finalizada en
        // campaignQueueService.js, para no inundar al operador.
        const byTenant = new Map();
        for (const c of candidates) {
            if (!byTenant.has(c.tenant_id)) byTenant.set(c.tenant_id, []);
            byTenant.get(c.tenant_id).push(c);
        }
        for (const [tenantId, calls] of byTenant) {
            try {
                createNotification({
                    tenantId,
                    type: 'dialer_calls_unknown',
                    title: '📞 Llamadas sin resultado confirmado',
                    message: `${calls.length} llamada${calls.length === 1 ? '' : 's'} iniciada${calls.length === 1 ? '' : 's'} hace más de ${STALE_MINUTES} minutos sin resultado confirmado. Revisá con el proveedor si se completaron.`,
                    link: 'dialer'
                });
            } catch (notifyErr) {
                console.warn('[DialerReconciliation] No se pudo notificar al tenant', tenantId, ':', notifyErr.message);
            }
        }
    });
}

let pollingInterval = null;
function startDialerReconciliationProcessor(intervalMs = 15 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        reconcileStaleInitiatedCalls().catch(err => console.error('[DialerReconciliation] Unhandled error:', err.message));
    }, intervalMs);
    pollingInterval.unref();
    console.log(`[DialerReconciliation] Polling processor started (interval: ${intervalMs}ms)`);
}

function stopDialerReconciliationProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[DialerReconciliation] Polling processor stopped');
    }
}

module.exports = { reconcileStaleInitiatedCalls, startDialerReconciliationProcessor, stopDialerReconciliationProcessor };

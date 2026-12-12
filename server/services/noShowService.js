/**
 * server/services/noShowService.js
 *
 * 6 nov 2026 (roadmap Enterprise de citas, gap #3 del informe): la tabla
 * `appointments` ya soporta el status 'no-show' en su CHECK constraint
 * (sql/13_APPOINTMENT_SCHEDULING.sql) pero nada lo seteaba nunca -- un
 * turno 'pending'/'confirmed' cuyo horario ya pasó se quedaba así para
 * siempre. Mismo patrón de polling + lock de Redis que reminderService.js.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');

// Margen de gracia antes de marcar no-show -- un turno que terminó hace
// menos de esto todavía puede confirmarse/cancelarse a mano sin pisarlo.
const GRACE_MINUTES = 30;

async function markNoShows() {
    return withLock(redis, 'no_show_processor', 250, async () => {
        const cutoff = new Date(Date.now() - GRACE_MINUTES * 60 * 1000).toISOString();
        const client = supabaseAdmin || supabase;

        const { data: candidates, error } = await client
            .from('appointments')
            .select('id, customer_id, start_time, services(name)')
            .in('status', ['pending', 'confirmed'])
            .lt('end_time', cutoff)
            .limit(200);

        if (error) {
            console.error('[NoShowService] Failed to query overdue appointments:', error.message);
            return;
        }
        if (!candidates || candidates.length === 0) return;

        const ids = candidates.map(c => c.id);
        const { error: updateError } = await client
            .from('appointments')
            .update({ status: 'no-show', updated_at: new Date().toISOString() })
            .in('id', ids);

        if (updateError) {
            console.error('[NoShowService] Failed to mark no-show:', updateError.message);
            return;
        }

        console.log(`[NoShowService] Marked ${ids.length} appointment(s) as no-show`);

        // Nota en el CRM por cada turno, mismo criterio que
        // confirmAppointment()/cancelAppointment() en appointmentService.js
        // -- no bloqueante, un fallo acá no debe reintentar el update de arriba.
        for (const apt of candidates) {
            if (!apt.customer_id) continue;
            try {
                const formattedTime = new Date(apt.start_time).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
                const serviceName = apt.services?.name || 'Servicio';
                // 18 nov 2026 (A18, tanda 3): mismo bug que en
                // appointmentService.js -- insert() no tira ante un error
                // de Postgrest, así que el catch de abajo nunca corría sin
                // este `if (error) throw`.
                const { error: noteInsertErr } = await client.from('lead_notes').insert({
                    lead_id: apt.customer_id,
                    author_id: 'system_bot',
                    content: `⚠️ El cliente no se presentó al turno del ${formattedTime} (${serviceName}). Marcado automáticamente como no-show.`
                });
                if (noteInsertErr) throw noteInsertErr;
            } catch (noteErr) {
                console.warn('[NoShowService] CRM note logging failed:', noteErr.message);
            }
        }
    });
}

let pollingInterval = null;
function startNoShowProcessor(intervalMs = 15 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        markNoShows().catch(err => console.error('[NoShowService] Unhandled error:', err.message));
    }, intervalMs);
    pollingInterval.unref();
    console.log(`[NoShowService] Polling processor started (interval: ${intervalMs}ms)`);
}

function stopNoShowProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[NoShowService] Polling processor stopped');
    }
}

module.exports = { markNoShows, startNoShowProcessor, stopNoShowProcessor };

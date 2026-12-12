const { getTenantDb } = require('../utils/tenantHelper');
const { getAdapterByInstanceId } = require('./adapterFactory');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { createNotification } = require('./notificationService');

/**
 * Schedules reminders in the database based on business settings.
 * 
 * @param {string} tenantId - Tenant identifier
 * @param {string} appointmentId - Appointment UUID
 * @param {Date} startTime - Appointment start time
 * @param {string} channel - Channel of delivery ('whatsapp', 'telegram', etc.)
 */
async function scheduleReminders(tenantId, appointmentId, startTime, channel = 'whatsapp') {
    const db = getTenantDb(tenantId);
    
    // Fetch settings for notification timing
    const { data: settings } = await db
        .from('business_settings')
        .select('reminder_minutes_before')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    const remindersBefore = settings?.reminder_minutes_before || [1440, 60]; // defaults to 24h and 1h

    const inserts = [];
    const now = new Date();

    for (const minutes of remindersBefore) {
        const scheduledTime = new Date(startTime.getTime() - minutes * 60 * 1000);
        
        // Only schedule if the reminder time is in the future
        if (scheduledTime > now) {
            inserts.push({
                appointment_id: appointmentId,
                scheduled_at: scheduledTime.toISOString(),
                channel: channel,
                sent_at: null
            });
        }
    }

    if (inserts.length > 0) {
        const client = supabaseAdmin || supabase;
        const { error } = await client.from('appointment_reminders').insert(inserts);
        if (error) {
            console.error(`[ReminderService] Error scheduling reminders:`, error.message);
        } else {
            console.log(`[ReminderService] Scheduled ${inserts.length} reminders for appointment ${appointmentId}`);
        }
    }
}

// Cache corta de timezone por tenant (evita 1 query extra por recordatorio
// dentro del mismo ciclo de polling; se re-lee en cada corrida de
// processDueReminders porque el Map se recrea cada vez que se llama).
async function getTenantTimezone(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await supabase
        .from('business_settings')
        .select('timezone')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const tz = data?.timezone || 'America/Mexico_City';
    cache.set(tenantId, tz);
    return tz;
}

const APPOINTMENT_REMINDERS_SELECT = `
    id,
    channel,
    appointment_id,
    retry_count,
    appointments (
        tenant_id,
        instance_id,
        customer_name,
        customer_phone,
        start_time,
        services (
            name
        )
    )
`;

/**
 * El envío de UN recordatorio -- extraído de processDueReminders() (25
 * nov 2026, mismo refactor que courseReminderService.js:
 * sendOneCourseReminder) para reusarlo desde sendRemindersNow() (botón
 * manual) sin duplicar el manejo de reintentos/errores que ya tenía su
 * propia cobertura de tests (tests/reminderServiceErrorHandling.test.js).
 * Comportamiento idéntico al que tenía adentro del for.
 */
async function sendOneReminder(rem, timezoneCache) {
    const apt = rem.appointments;
    const now = new Date().toISOString();
    if (!apt) {
        // Orphaned reminder, mark it sent to prevent loop
        // 18 nov 2026 (A18, tanda 3): no chequeaba `error` -- si
        // falla, este huérfano se vuelve a traer cada ciclo para
        // siempre (no manda nada real, pero nunca termina).
        const { error: orphanErr } = await supabase.from('appointment_reminders').update({ sent_at: now }).eq('id', rem.id);
        if (orphanErr) {
            console.error(`[ReminderService] No se pudo marcar como enviado el recordatorio huérfano ${rem.id}:`, {
                message: orphanErr.message, code: orphanErr.code, details: orphanErr.details, hint: orphanErr.hint
            });
        }
        return { ok: false, skipped: true };
    }

    const tenantTimezone = await getTenantTimezone(apt.tenant_id, timezoneCache);
    const formattedTime = new Date(apt.start_time).toLocaleString('es-MX', {
        timeZone: tenantTimezone,
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });

    const serviceName = apt.services?.name || 'su cita';
    const msgText = `🔔 Hola ${apt.customer_name}, te recordamos tu cita de *${serviceName}* para el día *${formattedTime}*. ¿Confirmas tu asistencia?`;

    try {
        // Retrieve adapter using the specific instance_id the appointment was booked on
        const adapter = await getAdapterByInstanceId(apt.instance_id);
        if (!adapter) {
            throw new Error(`No adapter found for instanceId: ${apt.instance_id}`);
        }

        // Dispatch message via adapter
        const cleanPhone = String(apt.customer_phone).trim();
        // Handle Baileys or native send
        await adapter.sendMessage(cleanPhone, msgText);

        // 18 nov 2026 (A18, tanda 3 -- el sitio mas importante de
        // este archivo): el mensaje YA SALIO. Si este update de
        // sent_at falla en silencio, el proximo ciclo de polling
        // (60s) vuelve a traer el MISMO recordatorio (sigue con
        // sent_at null) y le reenvia el mensaje al mismo cliente
        // real. Esto NO es un fallo de envio -- no puede caer en
        // el catch de abajo, que reintentaria el ENVIO (ya salio,
        // reenviar seria el bug, no el fix). Se loguea fuerte, se
        // notifica para que un humano lo marque a mano, y se pasa
        // al siguiente recordatorio sin tocar el contador de
        // reintentos de envio.
        const { error: markSentErr } = await supabase
            .from('appointment_reminders')
            .update({ sent_at: new Date().toISOString() })
            .eq('id', rem.id);

        if (markSentErr) {
            console.error(`[ReminderService] Recordatorio ${rem.id} SE ENVIO pero no se pudo marcar sent_at -- riesgo de reenvio duplicado:`, {
                message: markSentErr.message, code: markSentErr.code, details: markSentErr.details, hint: markSentErr.hint, reminderId: rem.id
            });
            createNotification({
                tenantId: apt.tenant_id,
                type: 'reminder_mark_sent_failed',
                title: '⚠️ Recordatorio enviado pero no se pudo registrar',
                message: `Se envió un recordatorio a ${apt.customer_name} pero no se pudo marcar como enviado -- revisá que no se duplique en el próximo ciclo.`,
                link: 'appointments'
            });
            return { ok: true, skipped: false };
        }

        console.log(`[ReminderService] Reminder sent successfully to ${cleanPhone} for appointment ${rem.appointment_id}`);
        return { ok: true, skipped: false };

    } catch (err) {
        console.error(`[ReminderService] Failed to send reminder id ${rem.id}:`, err.message);
        // Mark as sent after max retries to prevent infinite loop
        const MAX_RETRIES = 5;
        const { data: current } = await supabase
            .from('appointment_reminders')
            .select('retry_count')
            .eq('id', rem.id)
            .single();
        const retryCount = (current?.retry_count || 0) + 1;
        if (retryCount >= MAX_RETRIES) {
            console.error(`[ReminderService] Max retries (${MAX_RETRIES}) reached for reminder ${rem.id}, marking as failed.`);
            // 18 nov 2026 (A18, tanda 3): no chequeaba `error` -- acá
            // el envío real YA falló (estamos en el catch), así que
            // no hay riesgo de reenvío duplicado si este update
            // también falla -- pero sin loguearlo, el recordatorio
            // queda reintentando para siempre más allá de MAX_RETRIES.
            const { error: markFailedErr } = await supabase.from('appointment_reminders')
                .update({ sent_at: new Date().toISOString(), error: err.message })
                .eq('id', rem.id);
            if (markFailedErr) {
                console.error(`[ReminderService] No se pudo marcar como fallido el recordatorio ${rem.id} tras agotar reintentos:`, {
                    message: markFailedErr.message, code: markFailedErr.code, details: markFailedErr.details, hint: markFailedErr.hint
                });
            }
        } else {
            // 18 nov 2026 (A18, tanda 3): idem -- si no se persiste,
            // el próximo ciclo recalcula desde el retry_count viejo,
            // demorando llegar a MAX_RETRIES, pero no hay riesgo de
            // reenvío (el envío de este ciclo ya falló).
            const { error: retryIncErr } = await supabase.from('appointment_reminders')
                .update({ retry_count: retryCount })
                .eq('id', rem.id);
            if (retryIncErr) {
                console.error(`[ReminderService] No se pudo incrementar retry_count del recordatorio ${rem.id}:`, {
                    message: retryIncErr.message, code: retryIncErr.code, details: retryIncErr.details, hint: retryIncErr.hint
                });
            }
        }
        return { ok: false, skipped: false };
    }
}

/**
 * Periodically processes all due reminders and sends them via the appropriate bot instance adapter.
 */
async function processDueReminders() {
    return withLock(redis, 'reminder_processor', 250, async () => {
        const now = new Date().toISOString();

        // Query due reminders across ALL tenants (service role bypass client)
        const { data: reminders, error } = await supabase
            .from('appointment_reminders')
            .select(APPOINTMENT_REMINDERS_SELECT)
            .is('sent_at', null)
            .lte('scheduled_at', now)
            .limit(50); // limit batch size

        if (error) {
            console.error('[ReminderService] Failed to query due reminders:', error.message);
            return;
        }

        if (!reminders || reminders.length === 0) return;

        console.log(`[ReminderService] Processing ${reminders.length} due reminders...`);

        const timezoneCache = new Map();
        for (const rem of reminders) {
            await sendOneReminder(rem, timezoneCache);
        }
    });
}

/**
 * Fase demo (25 nov 2026, pedido del dueño -- misma lógica que
 * sendCourseRemindersNow() en courseReminderService.js): manda YA todos
 * los recordatorios de cita pendientes (sent_at IS NULL) de UN tenant,
 * ignorando scheduled_at. Pensado para el botón manual del operador --
 * aplica a cualquier negocio que use turnos (médico, restaurante,
 * etc.), porque appointment_reminders no es específico de un rubro.
 */
async function sendRemindersNow(tenantId) {
    if (!tenantId) throw new Error('tenantId es requerido');

    return withLock(redis, `reminder_processor_manual_${tenantId}`, 250, async () => {
        const { data: reminders, error } = await supabase
            .from('appointment_reminders')
            .select(APPOINTMENT_REMINDERS_SELECT)
            .is('sent_at', null)
            .limit(200);

        if (error) {
            console.error('[ReminderService] Falló la consulta de recordatorios (envío manual):', error.message);
            throw new Error('No se pudieron consultar los recordatorios pendientes');
        }

        // La query no puede filtrar por tenant_id directo (vive en la
        // tabla relacionada, appointments) -- se filtra el resultado.
        const propios = (reminders || []).filter((r) => r.appointments?.tenant_id === tenantId);
        if (propios.length === 0) {
            return { total: 0, sent: 0, failed: 0 };
        }

        console.log(`[ReminderService] Envío manual (demo): ${propios.length} recordatorios pendientes del tenant ${tenantId}.`);

        const timezoneCache = new Map();
        let sent = 0;
        let failed = 0;
        for (const rem of propios) {
            const result = await sendOneReminder(rem, timezoneCache);
            if (result.ok) sent++;
            else if (!result.skipped) failed++;
        }

        return { total: propios.length, sent, failed };
    });
}

/**
 * "Cuando entra el operador a la mañana, mira el estado": resumen de
 * recordatorios de cita de un tenant que DEBERÍAN haber salido y no
 * salieron -- vencidos (scheduled_at <= now, sent_at IS NULL, todavía
 * sin agotar reintentos) y fallidos (sent_at con error, es decir
 * agotaron MAX_RETRIES). Pensado para mostrarse como alerta apenas el
 * operador abre el panel de turnos, no un cron de horario fijo -- no
 * hay forma de saber desde el backend "cuándo es la mañana" de cada
 * operador, pero sí se puede chequear el estado real en el momento en
 * que abre la pantalla.
 */
async function getReminderHealthForTenant(tenantId) {
    if (!tenantId) throw new Error('tenantId es requerido');
    const now = new Date().toISOString();

    const { data: overdueRows, error: overdueErr } = await supabase
        .from('appointment_reminders')
        .select('id, appointments!inner(tenant_id, customer_name, start_time)')
        .is('sent_at', null)
        .lte('scheduled_at', now)
        .eq('appointments.tenant_id', tenantId)
        .limit(50);
    if (overdueErr) {
        console.error('[ReminderService] Falló la consulta de recordatorios vencidos (health check):', overdueErr.message);
        throw new Error('No se pudo consultar el estado de los recordatorios');
    }

    const { data: failedRows, error: failedErr } = await supabase
        .from('appointment_reminders')
        .select('id, appointments!inner(tenant_id, customer_name, start_time)')
        .not('sent_at', 'is', null)
        .not('error', 'is', null)
        .eq('appointments.tenant_id', tenantId)
        .limit(50);
    if (failedErr) {
        console.error('[ReminderService] Falló la consulta de recordatorios fallidos (health check):', failedErr.message);
        throw new Error('No se pudo consultar el estado de los recordatorios');
    }

    const toSummary = (rows) => (rows || []).map((r) => ({
        id: r.id,
        customerName: r.appointments?.customer_name || null,
        startTime: r.appointments?.start_time || null,
    }));

    return {
        overdueCount: (overdueRows || []).length,
        overdue: toSummary(overdueRows),
        failedCount: (failedRows || []).length,
        failed: toSummary(failedRows),
    };
}

// Start polling execution every 60 seconds
let pollingInterval = null;
function startReminderProcessor(intervalMs = 60000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(processDueReminders, intervalMs).unref();
    console.log(`[ReminderService] Polling processor started (interval: ${intervalMs}ms)`);
}

function stopReminderProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[ReminderService] Polling processor stopped');
    }
}

module.exports = {
    scheduleReminders,
    processDueReminders,
    sendRemindersNow,
    getReminderHealthForTenant,
    startReminderProcessor,
    stopReminderProcessor
};

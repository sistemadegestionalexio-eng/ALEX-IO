const { getTenantDb } = require('../utils/tenantHelper');
const { getAdapterByInstanceId } = require('./adapterFactory');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');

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

/**
 * Periodically processes all due reminders and sends them via the appropriate bot instance adapter.
 */
async function processDueReminders() {
    return withLock(redis, 'reminder_processor', 250, async () => {
        const now = new Date().toISOString();

        // Query due reminders across ALL tenants (service role bypass client)
        const { data: reminders, error } = await supabase
            .from('appointment_reminders')
            .select(`
                id,
                channel,
                appointment_id,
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
            `)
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
            const apt = rem.appointments;
            if (!apt) {
                // Orphaned reminder, mark it sent to prevent loop
                await supabase.from('appointment_reminders').update({ sent_at: now }).eq('id', rem.id);
                continue;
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

                // Update sent_at timestamp in database
                await supabase
                    .from('appointment_reminders')
                    .update({ sent_at: new Date().toISOString() })
                    .eq('id', rem.id);

                console.log(`[ReminderService] Reminder sent successfully to ${cleanPhone} for appointment ${rem.appointment_id}`);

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
                    await supabase.from('appointment_reminders')
                        .update({ sent_at: new Date().toISOString(), error: err.message })
                        .eq('id', rem.id);
                } else {
                    await supabase.from('appointment_reminders')
                        .update({ retry_count: retryCount })
                        .eq('id', rem.id);
                }
            }
        }
    });
}

// Start polling execution every 60 seconds
let pollingInterval = null;
function startReminderProcessor(intervalMs = 60000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(processDueReminders, intervalMs);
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
    startReminderProcessor, 
    stopReminderProcessor 
};

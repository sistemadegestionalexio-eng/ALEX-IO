/**
 * server/services/paymentReminderService.js
 *
 * Recordatorios de pago/cobranza sobre `collections_accounts` -- clon
 * deliberado de reminderService.js (citas), no una generalización de esa
 * función: mismo criterio ya aplicado 3 veces en este proyecto para
 * loops/procesadores (booking/dialer/tutor), cada feature tiene su propio
 * archivo. `appointment_reminders` está hard-wired a `appointments` vía FK
 * + join embebido -- no es reusable para esta fuente sin reescribir esa
 * consulta. Ver plan en elegant-pondering-babbage.md.
 *
 * A diferencia de reminderService.js (que NO pasa socketMap a
 * getAdapterByInstanceId, gap ya documentado), acá sí se pasa -- cierra
 * ese hueco para este motor nuevo sin tocar el existente.
 */
const { getAdapterByInstanceId } = require('./adapterFactory');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { whatsappSockets } = require('./whatsapp/whatsappRuntimeState');
const { verifyInstanceOwnership } = require('./whatsapp/instanceOwnership');

const db = () => supabaseAdmin || supabase;

/**
 * Agenda los recordatorios de una cuenta de cobranza -- uno por cada
 * offset configurado, antes Y después del vencimiento (dunning).
 */
async function schedulePaymentReminders(tenantId, collectionsAccountId, dueDate) {
    if (!collectionsAccountId || !dueDate) return;

    const { data: settings } = await db()
        .from('business_settings')
        .select('payment_reminder_days_before, payment_reminder_overdue_days')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    const daysBefore = settings?.payment_reminder_days_before || [3, 1];
    const overdueDays = settings?.payment_reminder_overdue_days || [1, 3, 7];
    const due = new Date(`${dueDate}T12:00:00`); // mediodía para evitar corrimiento de huso horario
    const now = new Date();
    const inserts = [];

    for (const days of daysBefore) {
        const scheduledAt = new Date(due.getTime() - days * 24 * 60 * 60 * 1000);
        if (scheduledAt > now) {
            inserts.push({ collections_account_id: collectionsAccountId, scheduled_at: scheduledAt.toISOString(), channel: 'whatsapp', sent_at: null });
        }
    }
    for (const days of overdueDays) {
        const scheduledAt = new Date(due.getTime() + days * 24 * 60 * 60 * 1000);
        if (scheduledAt > now) {
            inserts.push({ collections_account_id: collectionsAccountId, scheduled_at: scheduledAt.toISOString(), channel: 'whatsapp', sent_at: null });
        }
    }

    if (inserts.length === 0) return;

    const { error } = await db().from('payment_reminders').insert(inserts);
    if (error) {
        console.error('[PaymentReminderService] Error agendando recordatorios:', error.message);
    } else {
        console.log(`[PaymentReminderService] Agendados ${inserts.length} recordatorios para la cuenta ${collectionsAccountId}`);
    }
}

async function getTenantTimezone(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await db().from('business_settings').select('timezone').eq('tenant_id', tenantId).maybeSingle();
    const tz = data?.timezone || 'America/Mexico_City';
    cache.set(tenantId, tz);
    return tz;
}

// Fallback cuando la cuenta no tiene instance_id propio -- el bot Baileys
// más reciente del tenant, mismo criterio de ambigüedad ya aceptado en
// otros lugares del proyecto (GET /bots).
const fallbackInstanceCache = new Map();
async function getFallbackInstanceId(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await db()
        .from('whatsapp_sessions')
        .select('instance_id')
        .eq('tenant_id', tenantId)
        .eq('provider', 'baileys')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
    const instanceId = data?.instance_id || null;
    cache.set(tenantId, instanceId);
    return instanceId;
}

function formatMoney(amount, currency) {
    try {
        return new Intl.NumberFormat('es-MX', { style: 'currency', currency: currency || 'USD' }).format(Number(amount));
    } catch {
        return `${currency || 'USD'} ${amount}`;
    }
}

/**
 * Procesa los recordatorios de pago vencidos -- clon de
 * processDueReminders(), mismo lock/retry/manejo de errores.
 */
async function processDuePaymentReminders() {
    return withLock(redis, 'payment_reminder_processor', 250, async () => {
        const now = new Date().toISOString();

        const { data: reminders, error } = await db()
            .from('payment_reminders')
            .select(`
                id,
                channel,
                scheduled_at,
                retry_count,
                collections_accounts (
                    id,
                    tenant_id,
                    instance_id,
                    debtor_name,
                    phone,
                    amount_due,
                    currency,
                    due_date
                )
            `)
            .is('sent_at', null)
            .lte('scheduled_at', now)
            .limit(50);

        if (error) {
            console.error('[PaymentReminderService] Falló la consulta de recordatorios vencidos:', error.message);
            return;
        }
        if (!reminders || reminders.length === 0) return;

        console.log(`[PaymentReminderService] Procesando ${reminders.length} recordatorios de pago vencidos...`);

        const timezoneCache = new Map();

        for (const rem of reminders) {
            const acct = rem.collections_accounts;
            if (!acct) {
                // 18 nov 2026 (A18, tanda 1): sin chequear `error`, un
                // fallo acá ni siquiera se enteraba -- el recordatorio
                // huérfano (sin cuenta asociada) seguía apareciendo en
                // cada ciclo. No se tira (no hay nada más que hacer con
                // una fila huérfana), pero ahora se loguea fuerte.
                const { error: orphanErr } = await db().from('payment_reminders').update({ sent_at: now }).eq('id', rem.id);
                if (orphanErr) {
                    console.error(`[PaymentReminderService] No se pudo marcar como enviado el recordatorio huérfano ${rem.id}:`, {
                        message: orphanErr?.message, code: orphanErr?.code, details: orphanErr?.details, hint: orphanErr?.hint
                    });
                }
                continue;
            }

            const tenantTimezone = await getTenantTimezone(acct.tenant_id, timezoneCache);
            const formattedDue = acct.due_date
                ? new Date(`${acct.due_date}T12:00:00`).toLocaleDateString('es-MX', { timeZone: tenantTimezone, day: '2-digit', month: '2-digit', year: 'numeric' })
                : 'próximamente';
            const isOverdue = acct.due_date && new Date(`${acct.due_date}T12:00:00`) < new Date(rem.scheduled_at);
            const amountText = formatMoney(acct.amount_due, acct.currency);
            const name = acct.debtor_name || 'hola';

            const msgText = isOverdue
                ? `🔔 Hola ${name}, tu pago de *${amountText}* venció el *${formattedDue}* y sigue pendiente. ¿Podemos ayudarte a regularizarlo?`
                : `🔔 Hola ${name}, te recordamos que tenés un pago de *${amountText}* que vence el *${formattedDue}*.`;

            try {
                const instanceId = acct.instance_id || await getFallbackInstanceId(acct.tenant_id, fallbackInstanceCache);
                if (!instanceId) throw new Error(`Sin instance_id para el tenant ${acct.tenant_id} y sin bot de WhatsApp disponible como fallback`);

                // SECURITY FIX (auditoría 43277ea, bug #2 -- defensa en
                // profundidad): si acct.instance_id viene seteado, confirmar
                // que esa sesión pertenece de verdad a acct.tenant_id antes
                // de usarla para mandar. El fix real está en dialerRoutes.js
                // (ya no se puede insertar una cuenta con un instanceId
                // ajeno), pero una fila vieja/corrupta no debe poder mandar
                // igual desde el bot de otro negocio.
                if (acct.instance_id) {
                    const owns = await verifyInstanceOwnership(acct.instance_id, acct.tenant_id);
                    if (!owns) throw new Error(`instance_id ${acct.instance_id} no pertenece al tenant ${acct.tenant_id} -- recordatorio bloqueado`);
                }

                const adapter = await getAdapterByInstanceId(instanceId, whatsappSockets);
                if (!adapter) throw new Error(`No se pudo obtener el adaptador para instanceId: ${instanceId}`);

                const cleanPhone = String(acct.phone).trim();
                await adapter.sendMessage(cleanPhone, msgText);

                // 18 nov 2026 (A18, tanda 1): este update es EL crítico de
                // los 4 de este archivo -- el mensaje ya se mandó. Si
                // marcar sent_at fallaba en silencio (sin chequear error),
                // el catch de abajo nunca se enteraba de que esto era un
                // error de BASE, no de ENVÍO -- en el peor caso, otra
                // lógica podría haber tratado esto como "no enviado" y
                // reintentado, duplicando el mensaje. Ahora se chequea acá
                // mismo, DENTRO del try, para que un fallo de este update
                // no cite el catch genérico de abajo (que asume que el
                // envío fue lo que falló).
                const { error: markSentErr } = await db().from('payment_reminders').update({ sent_at: new Date().toISOString() }).eq('id', rem.id);
                if (markSentErr) {
                    console.error(`[PaymentReminderService] El mensaje a ${cleanPhone} SÍ se mandó, pero no se pudo marcar sent_at (riesgo de reenvío duplicado si no se corrige):`, {
                        message: markSentErr?.message, code: markSentErr?.code, details: markSentErr?.details, hint: markSentErr?.hint,
                        reminderId: rem.id
                    });
                } else {
                    console.log(`[PaymentReminderService] Recordatorio enviado a ${cleanPhone} (cuenta ${acct.id})`);
                }
            } catch (err) {
                console.error(`[PaymentReminderService] Falló el recordatorio id ${rem.id}:`, err.message);
                const MAX_RETRIES = 5;
                const retryCount = (rem.retry_count || 0) + 1;
                if (retryCount >= MAX_RETRIES) {
                    console.error(`[PaymentReminderService] Máximo de reintentos (${MAX_RETRIES}) alcanzado para ${rem.id}, se marca como fallido.`);
                    const { error: failErr } = await db().from('payment_reminders').update({ sent_at: new Date().toISOString(), error: err.message }).eq('id', rem.id);
                    if (failErr) {
                        console.error(`[PaymentReminderService] No se pudo marcar como fallido el recordatorio ${rem.id} (va a seguir reintentando indefinidamente):`, {
                            message: failErr?.message, code: failErr?.code, details: failErr?.details, hint: failErr?.hint
                        });
                    }
                } else {
                    const { error: retryErr } = await db().from('payment_reminders').update({ retry_count: retryCount }).eq('id', rem.id);
                    if (retryErr) {
                        console.error(`[PaymentReminderService] No se pudo guardar el retry_count del recordatorio ${rem.id}:`, {
                            message: retryErr?.message, code: retryErr?.code, details: retryErr?.details, hint: retryErr?.hint
                        });
                    }
                }
            }
        }
    });
}

let pollingInterval = null;
function startPaymentReminderProcessor(intervalMs = 60000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(processDuePaymentReminders, intervalMs).unref();
    console.log(`[PaymentReminderService] Procesador de recordatorios de pago iniciado (intervalo: ${intervalMs}ms)`);
}

function stopPaymentReminderProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
    }
}

module.exports = {
    schedulePaymentReminders,
    processDuePaymentReminders,
    startPaymentReminderProcessor,
    stopPaymentReminderProcessor
};

/**
 * server/services/followUp/followUpAppointmentChecks.js
 *
 * Extraído de followUpAgentService.js (refactor de estructura, cero
 * cambio de comportamiento) -- chequeos de turnos del Agente de
 * Seguimiento: ítems 8/9/10 (sin confirmar / no-show / cancelado) y 12
 * (controles periódicos vencidos).
 */
const { supabase, supabaseAdmin } = require('../supabaseClient');
const {
    rulesFor,
    loosestBound,
    getCompanyName,
    getTemplateConfig,
    draftFollowUpMessage,
    sendFollowUp,
    logCampaignJob
} = require('./followUpHelpers');
const { createNotification } = require('../notificationService');

// 18 nov 2026 (A18, tanda 3 -- el sitio mas importante de este archivo,
// mismo patron que reminderService.js/courseReminderService.js): si
// result.sent es true, el mensaje de seguimiento YA SALIO de verdad. Si
// marcar followup_sent_at falla en silencio, la proxima corrida de este
// mismo chequeo vuelve a encontrar el turno (sigue con followup_sent_at
// null) y le reenvia el seguimiento al mismo cliente real. Se loguea
// fuerte y se notifica -- no hay un camino de reintento/max-retries del
// que haya que cuidarse acá (este archivo no tiene uno), pero tampoco se
// debe asumir que el marcado funciono.
async function markFollowupSent(apt) {
    const { error } = await db().from('appointments').update({ followup_sent_at: new Date().toISOString() }).eq('id', apt.id);
    if (error) {
        console.error(`[FollowUpAgent] Se mandó el seguimiento de turno pero no se pudo marcar followup_sent_at (apt ${apt.id}) -- riesgo de reenvío duplicado:`, {
            message: error.message, code: error.code, details: error.details, hint: error.hint, appointmentId: apt.id
        });
        createNotification({
            tenantId: apt.tenant_id,
            type: 'appointment_followup_mark_sent_failed',
            title: '⚠️ Seguimiento de turno enviado pero no se pudo registrar',
            message: `Se envió un mensaje de seguimiento a ${apt.customer_name || 'un cliente'} pero no se pudo marcar como enviado -- revisá que no se duplique en la próxima corrida.`,
            link: 'appointments'
        });
    }
}

const db = () => supabaseAdmin || supabase;

// --- Ítems 8, 9, 10: seguimiento de citas (sin confirmar / no-show / cancelada) ---

async function checkAppointmentFollowUp(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const looseUnconfirmedDeadline = new Date(Date.now() + loosestBound(rulesByTenant, tenantIds, 'APPOINTMENT_UNCONFIRMED_HOURS_BEFORE', 'max') * 3600000).toISOString();

    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_name, customer_phone, start_time, status, followup_sent_at, services(name), leads:customer_id(last_message_at)')
        .in('tenant_id', tenantIds)
        .is('followup_sent_at', null)
        .or(`and(status.eq.pending,start_time.lte.${looseUnconfirmedDeadline}),status.eq.no-show,status.eq.cancelled`)
        .limit(200);

    if (error) {
        console.error('[FollowUpAgent] Error consultando appointments:', error.message);
        return;
    }

    for (const apt of appts || []) {
        const tr = rulesFor(rulesByTenant, apt.tenant_id);
        let reason;
        if (apt.status === 'pending') {
            // Refina el fetch laxo de arriba con el deadline REAL de este tenant.
            const trueDeadline = Date.now() + tr.APPOINTMENT_UNCONFIRMED_HOURS_BEFORE * 3600000;
            if (new Date(apt.start_time).getTime() > trueDeadline) continue;
            reason = `Turno de ${apt.services?.name || 'un servicio'} sin confirmar, próximo a la hora agendada -- pedir confirmación`;
        } else if (apt.status === 'no-show') {
            reason = `El cliente no se presentó a su turno de ${apt.services?.name || 'un servicio'} -- ofrecer reprogramar sin reprochar`;
        } else if (apt.status === 'cancelled') {
            reason = `El cliente canceló su turno de ${apt.services?.name || 'un servicio'} -- ofrecer reprogramar`;
        } else {
            continue;
        }

        const phone = String(apt.customer_phone || '').replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(apt.instance_id, sessionCache);
        const { appointmentTemplate, language, customPrompt } = await getTemplateConfig(apt.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName, customPrompt });

        const result = await sendFollowUp({
            tenantId: apt.tenant_id,
            instanceId: apt.instance_id,
            phone,
            message,
            lastMessageAt: apt.leads?.last_message_at || null,
            templateName: appointmentTemplate,
            templateParams: [apt.customer_name || 'Cliente', companyName || 'nuestro negocio', apt.services?.name || 'tu servicio'],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${appointmentTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        if (result.sent) {
            await markFollowupSent(apt);
        }
    }
}

// --- Ítem 12 (Fase 2): controles periódicos vencidos ---

async function checkPeriodicControls(tenantIds, sessionCache, templateCache) {
    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_id, customer_name, customer_phone, service_id, start_time, status, followup_sent_at, services(name, recurrence_days), leads:customer_id(last_message_at)')
        .in('tenant_id', tenantIds)
        .eq('status', 'confirmed')
        .lt('start_time', new Date().toISOString())
        .not('customer_id', 'is', null)
        .limit(1000);

    if (error) {
        console.error('[FollowUpAgent] Error consultando controles periódicos:', error.message);
        return;
    }

    // Quedarse con el turno MÁS RECIENTE por (customer_id, service_id) --
    // si el cliente ya volvió después para el mismo servicio, ese turno
    // viejo no cuenta para decidir si "le toca".
    const latestByKey = new Map();
    for (const apt of appts || []) {
        if (!apt.services?.recurrence_days) continue;
        const key = `${apt.customer_id}:${apt.service_id}`;
        const existing = latestByKey.get(key);
        if (!existing || apt.start_time > existing.start_time) latestByKey.set(key, apt);
    }

    for (const apt of latestByKey.values()) {
        if (apt.followup_sent_at) continue;
        const daysSince = (Date.now() - new Date(apt.start_time).getTime()) / 86400000;
        if (daysSince < apt.services.recurrence_days) continue;

        const phone = String(apt.customer_phone || '').replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(apt.instance_id, sessionCache);
        const reason = `Le toca un control de ${apt.services.name} hace ${Math.floor(daysSince)} días, recordarle sin apurar`;
        const { appointmentTemplate, language, customPrompt } = await getTemplateConfig(apt.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName, customPrompt });

        const result = await sendFollowUp({
            tenantId: apt.tenant_id,
            instanceId: apt.instance_id,
            phone,
            message,
            lastMessageAt: apt.leads?.last_message_at || null,
            templateName: appointmentTemplate,
            templateParams: [apt.customer_name || 'Cliente', companyName || 'nuestro negocio', apt.services.name],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${appointmentTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        if (result.sent) {
            await markFollowupSent(apt);
        }
    }
}

module.exports = { checkAppointmentFollowUp, checkPeriodicControls };

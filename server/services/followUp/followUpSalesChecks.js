/**
 * server/services/followUp/followUpSalesChecks.js
 *
 * Extraído de followUpAgentService.js (refactor de estructura, cero
 * cambio de comportamiento) -- chequeos de leads/retención/upsell del
 * Agente de Seguimiento: ítems 1, 3, 4, 5 (temperatura/inactividad +
 * reactivación), 6 (cumpleaños), 15 (cross-sell), 16 (pedido de reseña),
 * 17 (alerta de renovación).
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

const db = () => supabaseAdmin || supabase;

// --- Ítems 1, 3, 4, 5: seguimiento de leads por temperatura/inactividad,
// más reactivación de clientes convertidos inactivos (ítem 5, Fase 2 --
// usa `stage='converted'`, que ya existe en el enum real de
// crmProService.js, sin necesitar columnas nuevas) ---

async function checkLeadEngagement(tenantIds, sessionCache, templateCache, rulesByTenant) {
    // Query batch: SQL no puede aplicar un cutoff distinto por tenant, así
    // que se usa el límite más laxo del lote acá y se refina con precisión
    // por tenant abajo, en el loop.
    const looseMaxFollowupCount = loosestBound(rulesByTenant, tenantIds, 'MAX_FOLLOWUP_COUNT', 'max');
    const looseCooldownCutoff = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'FOLLOWUP_COOLDOWN_DAYS', 'min') * 86400000).toISOString();

    const { data: leads, error } = await db()
        .from('leads')
        .select('id, tenant_id, instance_id, remote_jid, phone, name, temperature, stage, last_message_at, last_followup_at, followup_count')
        .in('tenant_id', tenantIds)
        .not('last_message_at', 'is', null)
        .lt('followup_count', looseMaxFollowupCount)
        .or(`last_followup_at.is.null,last_followup_at.lt.${looseCooldownCutoff}`)
        .limit(200);

    if (error) {
        console.error('[FollowUpAgent] Error consultando leads:', error.message);
        return;
    }

    for (const lead of leads || []) {
        const tr = rulesFor(rulesByTenant, lead.tenant_id);
        if ((lead.followup_count || 0) >= tr.MAX_FOLLOWUP_COUNT) continue;
        if (lead.last_followup_at && new Date(lead.last_followup_at).getTime() >= Date.now() - tr.FOLLOWUP_COOLDOWN_DAYS * 86400000) continue;

        const lastMsgTime = new Date(lead.last_message_at).getTime();
        const cutoffCold = Date.now() - tr.COLD_LEAD_DAYS * 86400000;
        const cutoffHot = Date.now() - tr.HOT_STALLED_DAYS * 86400000;
        const cutoffWarm = Date.now() - tr.WARM_NURTURE_DAYS * 86400000;
        const cutoffReactivation = Date.now() - tr.REACTIVATION_INACTIVE_DAYS * 86400000;

        const temp = (lead.temperature || '').toLowerCase();
        let reason = null;
        if (lead.stage === 'converted' && lastMsgTime < cutoffReactivation) {
            reason = 'Cliente que ya convirtió antes pero dejó de escribir hace tiempo, reactivar sin sonar a venta forzada';
        } else if (temp === 'cold' && lastMsgTime < cutoffCold) {
            reason = 'Lead frío hace varios días, re-enganchar con interés genuino';
        } else if (temp === 'hot' && lastMsgTime < cutoffHot) {
            reason = 'Lead caliente que se estancó sin convertir, insistir con valor sin ser pesado';
        } else if (temp === 'warm' && lastMsgTime < cutoffWarm) {
            reason = 'Lead tibio, nutrir con contenido de valor, sin venta directa';
        }
        if (!reason) continue;

        const phone = String(lead.phone || (lead.remote_jid || '').split('@')[0]).replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(lead.instance_id, sessionCache);
        const { reengagementTemplate, language, customPrompt } = await getTemplateConfig(lead.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: lead.name, companyName, customPrompt });

        const result = await sendFollowUp({
            tenantId: lead.tenant_id,
            instanceId: lead.instance_id,
            phone,
            message,
            lastMessageAt: lead.last_message_at,
            templateName: reengagementTemplate,
            templateParams: [lead.name || 'Cliente', companyName || 'nuestro negocio'],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: lead.tenant_id, instanceId: lead.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        if (result.sent) {
            await db().from('leads').update({
                last_followup_at: new Date().toISOString(),
                followup_count: (lead.followup_count || 0) + 1
            }).eq('id', lead.id);
        }
    }
}

// --- Ítem 6 (Fase 2): fechas especiales (cumpleaños) ---

async function checkSpecialDates(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const { data: leads, error } = await db()
        .from('leads')
        .select('id, tenant_id, instance_id, remote_jid, phone, name, birthday, last_message_at, last_followup_at')
        .in('tenant_id', tenantIds)
        .not('birthday', 'is', null)
        .limit(500);

    if (error) {
        console.error('[FollowUpAgent] Error consultando cumpleaños:', error.message);
        return;
    }

    const today = new Date();
    const todayMonth = today.getUTCMonth();
    const todayDate = today.getUTCDate();

    for (const lead of leads || []) {
        const bday = new Date(lead.birthday);
        if (bday.getUTCMonth() !== todayMonth || bday.getUTCDate() !== todayDate) continue;
        const tr = rulesFor(rulesByTenant, lead.tenant_id);
        const cooldownCutoff = Date.now() - tr.BIRTHDAY_COOLDOWN_DAYS * 86400000;
        if (lead.last_followup_at && new Date(lead.last_followup_at).getTime() > cooldownCutoff) continue; // ya se lo saludó hace poco

        const phone = String(lead.phone || (lead.remote_jid || '').split('@')[0]).replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(lead.instance_id, sessionCache);
        const reason = 'Hoy es el cumpleaños del cliente, saludarlo con calidez de parte del negocio';
        const { reengagementTemplate, language, customPrompt } = await getTemplateConfig(lead.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: lead.name, companyName, customPrompt });

        // No hay template de cumpleaños aprobado todavía (ver CLAUDE.md
        // sección 22) -- se reusa el de re-enganche solo como último
        // recurso; si el tenant no lo aprobó tampoco, sendFollowUp salta
        // el envío en vez de mandar texto libre fuera de la ventana.
        const result = await sendFollowUp({
            tenantId: lead.tenant_id,
            instanceId: lead.instance_id,
            phone,
            message,
            lastMessageAt: lead.last_message_at,
            templateName: reengagementTemplate,
            templateParams: [lead.name || 'Cliente', companyName || 'nuestro negocio'],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: lead.tenant_id, instanceId: lead.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        if (result.sent) {
            await db().from('leads').update({ last_followup_at: new Date().toISOString() }).eq('id', lead.id);
        }
    }
}

// --- Ítem 15 (Fase 2): cross-sell / upsell según historial ---

async function checkCrossSell(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const looseDelayDeadline = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'CROSS_SELL_DELAY_HOURS', 'min') * 3600000).toISOString();

    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_id, customer_name, customer_phone, service_id, start_time, status, cross_sell_sent_at, services(name, suggested_service_id), leads:customer_id(last_message_at)')
        .in('tenant_id', tenantIds)
        .eq('status', 'confirmed')
        .lt('start_time', looseDelayDeadline)
        .is('cross_sell_sent_at', null)
        .not('customer_id', 'is', null)
        .limit(500);

    if (error) {
        console.error('[FollowUpAgent] Error consultando cross-sell:', error.message);
        return;
    }

    for (const apt of appts || []) {
        const tr = rulesFor(rulesByTenant, apt.tenant_id);
        if (new Date(apt.start_time).getTime() >= Date.now() - tr.CROSS_SELL_DELAY_HOURS * 3600000) continue;

        const suggestedId = apt.services?.suggested_service_id;
        if (!suggestedId) continue;

        // No ofrecer si ya tiene un turno futuro para el servicio sugerido.
        const { data: futureAppt } = await db()
            .from('appointments')
            .select('id')
            .eq('customer_id', apt.customer_id)
            .eq('service_id', suggestedId)
            .gt('start_time', new Date().toISOString())
            .limit(1)
            .maybeSingle();
        if (futureAppt) {
            await db().from('appointments').update({ cross_sell_sent_at: new Date().toISOString() }).eq('id', apt.id);
            continue;
        }

        const { data: suggestedService } = await db().from('services').select('name').eq('id', suggestedId).maybeSingle();
        if (!suggestedService) continue;

        const phone = String(apt.customer_phone || '').replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(apt.instance_id, sessionCache);
        const reason = `Ya completó ${apt.services.name}, ofrecerle ${suggestedService.name} como el siguiente paso natural, sin presionar`;
        const { reengagementTemplate, language, customPrompt } = await getTemplateConfig(apt.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName, customPrompt });

        const result = await sendFollowUp({
            tenantId: apt.tenant_id,
            instanceId: apt.instance_id,
            phone,
            message,
            lastMessageAt: apt.leads?.last_message_at || null,
            templateName: reengagementTemplate,
            templateParams: [apt.customer_name || 'Cliente', companyName || 'nuestro negocio'],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        await db().from('appointments').update({ cross_sell_sent_at: new Date().toISOString() }).eq('id', apt.id);
    }
}

// --- Ítem 16 (Fase 2): pedido de reseña/testimonio ---

async function checkReviewRequest(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const looseDelayDeadline = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'REVIEW_REQUEST_DELAY_HOURS', 'min') * 3600000).toISOString();

    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_id, customer_name, customer_phone, start_time, status, review_requested_at, services(name), leads:customer_id(last_message_at)')
        .in('tenant_id', tenantIds)
        .eq('status', 'confirmed')
        .lt('start_time', looseDelayDeadline)
        .is('review_requested_at', null)
        .limit(500);

    if (error) {
        console.error('[FollowUpAgent] Error consultando pedidos de reseña:', error.message);
        return;
    }

    for (const apt of appts || []) {
        const tr = rulesFor(rulesByTenant, apt.tenant_id);
        if (new Date(apt.start_time).getTime() >= Date.now() - tr.REVIEW_REQUEST_DELAY_HOURS * 3600000) continue;

        const phone = String(apt.customer_phone || '').replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(apt.instance_id, sessionCache);
        const reason = `Terminó su ${apt.services?.name || 'turno'} hace unas horas, pedirle amablemente una reseña/testimonio, sin insistir si no responde`;
        const { reengagementTemplate, language, customPrompt } = await getTemplateConfig(apt.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName, customPrompt });

        const result = await sendFollowUp({
            tenantId: apt.tenant_id,
            instanceId: apt.instance_id,
            phone,
            message,
            lastMessageAt: apt.leads?.last_message_at || null,
            templateName: reengagementTemplate,
            templateParams: [apt.customer_name || 'Cliente', companyName || 'nuestro negocio'],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        await db().from('appointments').update({ review_requested_at: new Date().toISOString() }).eq('id', apt.id);
    }
}

// --- Ítem 17 (Fase 2): alerta de renovación ---

async function checkRenewalAlert(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const looseUpcomingDeadline = new Date(Date.now() + loosestBound(rulesByTenant, tenantIds, 'RENEWAL_REMINDER_DAYS_BEFORE', 'max') * 86400000).toISOString();
    const looseReminderCooldownCutoff = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'RENEWAL_REMINDER_COOLDOWN_DAYS', 'min') * 86400000).toISOString();

    const { data: subs, error } = await db()
        .from('customer_subscriptions')
        .select('id, tenant_id, lead_id, service_id, renews_at, status, last_renewal_reminder_at, leads:lead_id(instance_id, name, phone, remote_jid, last_message_at), services(name)')
        .in('tenant_id', tenantIds)
        .eq('status', 'active')
        .lte('renews_at', looseUpcomingDeadline)
        .or(`last_renewal_reminder_at.is.null,last_renewal_reminder_at.lt.${looseReminderCooldownCutoff}`)
        .limit(500);

    if (error) {
        console.error('[FollowUpAgent] Error consultando renovaciones:', error.message);
        return;
    }

    for (const sub of subs || []) {
        const lead = sub.leads;
        if (!lead) continue;

        const tr = rulesFor(rulesByTenant, sub.tenant_id);
        if (new Date(sub.renews_at).getTime() > Date.now() + tr.RENEWAL_REMINDER_DAYS_BEFORE * 86400000) continue;
        if (sub.last_renewal_reminder_at && new Date(sub.last_renewal_reminder_at).getTime() >= Date.now() - tr.RENEWAL_REMINDER_COOLDOWN_DAYS * 86400000) continue;
        const phone = String(lead.phone || (lead.remote_jid || '').split('@')[0]).replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(lead.instance_id, sessionCache);
        const daysLeft = Math.ceil((new Date(sub.renews_at).getTime() - Date.now()) / 86400000);
        const reason = `Su ${sub.services?.name || 'suscripción/membresía'} vence en ${daysLeft} día(s), recordarle que renueve sin sonar a cobro agresivo`;
        const { reengagementTemplate, language, customPrompt } = await getTemplateConfig(sub.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: lead.name, companyName, customPrompt });

        const result = await sendFollowUp({
            tenantId: sub.tenant_id,
            instanceId: lead.instance_id,
            phone,
            message,
            lastMessageAt: lead.last_message_at,
            templateName: reengagementTemplate,
            templateParams: [lead.name || 'Cliente', companyName || 'nuestro negocio'],
            templateLanguage: language
        });
        await logCampaignJob({ tenantId: sub.tenant_id, instanceId: lead.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : (result.deferred ? 'deferred' : 'skipped'), error: result.reason });

        await db().from('customer_subscriptions').update({ last_renewal_reminder_at: new Date().toISOString() }).eq('id', sub.id);
    }
}

module.exports = { checkLeadEngagement, checkSpecialDates, checkCrossSell, checkReviewRequest, checkRenewalAlert };

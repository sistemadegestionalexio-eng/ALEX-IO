/**
 * server/services/followUpAgentService.js
 *
 * Fase 1 del agente de seguimiento de leads/pacientes (CLAUDE.md sección 22).
 * Construido directo en el backend (no Claude Managed Agents todavía --
 * decisión del dueño, 11 julio 2026): mismo patrón que reminderService.js,
 * polling + lock distribuido por Redis (necesario porque infra/ puede correr
 * 2+ droplets, ver sección 19 Parte D), Claude API normal para redactar los
 * mensajes.
 *
 * Cubre los 8 ítems del catálogo que ya corren con el schema actual (Fase 1):
 *   1, 3, 4  -> checkLeadEngagement()      (lead frío / caliente sin
 *                                            conversión / nutrición tibia --
 *                                            mismo mecanismo, distinto
 *                                            umbral de días según temperature)
 *   8, 9, 10 -> checkAppointmentFollowUp() (turno sin confirmar / no-show /
 *                                            cancelado)
 *   18       -> checkDailySummary()        (resumen interno al dueño)
 *   19       -> checkStaleEscalation()     (conversación pausada sin
 *                                            respuesta humana hace rato)
 *
 * Es un upsell pago (business_settings.followup_agent_enabled, default
 * false) -- no corre para tenants que no lo tengan prendido.
 *
 * Los 4 ítems marcados ⚠️ en el plan (7, 11, 13, 14) NO están acá --
 * necesitan un mecanismo de aprobación humana/de tenant que todavía no
 * existe, quedan para una fase posterior.
 */

const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { getAdapterByInstanceId } = require('./adapterFactory');
const { loadInstanceConfig } = require('./instanceLoader');
const optOutService = require('./optOutService');
const { sendOwnerAlertEmail } = require('./emailChannel');

const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const db = () => supabaseAdmin || supabase;

// Reglas por defecto -- ajustables, ver CLAUDE.md sección 22 punto 4
// (el dueño no fijó números exactos todavía; estos son valores de partida
// razonables, no una decisión de negocio cerrada).
const RULES = {
    COLD_LEAD_DAYS: 5,
    HOT_STALLED_DAYS: 3,
    WARM_NURTURE_DAYS: 7,
    FOLLOWUP_COOLDOWN_DAYS: 7,
    MAX_FOLLOWUP_COUNT: 3,
    APPOINTMENT_UNCONFIRMED_HOURS_BEFORE: 24,
    STALE_HUMAN_ESCALATION_HOURS: 12,
    DAILY_SUMMARY_MIN_GAP_HOURS: 20 // evita duplicar el resumen si el ciclo corre varias veces al día
};

// --- Helpers compartidos ---

async function getEnabledTenantIds() {
    const { data, error } = await db()
        .from('business_settings')
        .select('tenant_id')
        .eq('followup_agent_enabled', true);
    if (error) {
        console.error('[FollowUpAgent] Error leyendo tenants habilitados:', error.message);
        return [];
    }
    return (data || []).map(r => r.tenant_id);
}

async function draftFollowUpMessage({ reason, leadName, companyName, context }) {
    if (!ANTHROPIC_KEY) {
        console.warn('[FollowUpAgent] ANTHROPIC_API_KEY no configurada, no se puede redactar. Saltando.');
        return null;
    }

    const systemPrompt = `Sos un asistente de re-enganche de clientes por WhatsApp para el negocio "${companyName || 'este negocio'}".
Redactá UN solo mensaje corto (máximo 300 caracteres), en español neutro, tono cordial y directo, sin markdown, con máximo 1 emoji.
No inventes datos que no te dieron (precios, fechas, promociones específicas) -- si no tenés ese dato, no lo menciones.
Respondé ÚNICAMENTE con el texto del mensaje final, sin comillas ni explicación.`;

    const userPayload = `Motivo del seguimiento: ${reason}
Nombre del cliente: ${leadName || 'sin nombre registrado (no lo inventes, saludá genérico)'}
Contexto adicional: ${context || 'ninguno'}`;

    try {
        const response = await axios.post('https://api.anthropic.com/v1/messages', {
            model: 'claude-3-5-sonnet-20241022',
            max_tokens: 150,
            temperature: 0.6,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPayload }]
        }, {
            headers: {
                'x-api-key': ANTHROPIC_KEY,
                'anthropic-version': '2023-06-01',
                'content-type': 'application/json'
            },
            timeout: 15000
        });
        return (response.data.content[0].text || '').trim();
    } catch (err) {
        console.error('[FollowUpAgent] Falló la redacción con Claude:', err.message);
        return null;
    }
}

async function logCampaignJob({ tenantId, instanceId, phone, message, status, error }) {
    try {
        await db().from('campaign_jobs').insert({
            tenant_id: tenantId,
            campaign_id: `followup-agent-${new Date().toISOString().slice(0, 10)}`,
            instance_id: instanceId,
            user_phone: phone || '',
            message: message || '',
            channel: 'whatsapp',
            status,
            sent_at: status === 'sent' ? new Date().toISOString() : null,
            error_message: error || null
        });
    } catch (e) {
        console.error('[FollowUpAgent] No se pudo loguear en campaign_jobs:', e.message);
    }
}

/**
 * Envía un mensaje de seguimiento respetando opt-out y, para canales que no
 * son Baileys (Meta Cloud API y similares), la ventana de 24hs de WhatsApp
 * Business -- ver hallazgo en CLAUDE.md sección 22: `isTemplate` todavía no
 * está cableado en el envío real, así que para esos canales NO se manda
 * texto libre (Meta lo rechazaría o penalizaría la cuenta); se salta y se
 * deja logueado para revisión manual.
 */
async function sendFollowUp({ tenantId, instanceId, phone, message }) {
    if (!phone || !message) return { sent: false, reason: 'missing_phone_or_message' };

    const optedOut = await optOutService.isOptedOut(tenantId, 'whatsapp', phone);
    if (optedOut) return { sent: false, reason: 'opted_out' };

    const config = await loadInstanceConfig(instanceId);
    if (!config) return { sent: false, reason: 'no_instance_config' };

    if (config.provider !== 'baileys') {
        console.warn(`[FollowUpAgent] Instancia ${instanceId} usa provider="${config.provider}" -- requiere Message Template aprobado por Meta y "isTemplate" cableado, ninguno de los dos existe todavía. Saltando envío.`);
        return { sent: false, reason: 'meta_template_not_wired' };
    }

    try {
        const adapter = await getAdapterByInstanceId(instanceId);
        if (!adapter) return { sent: false, reason: 'no_adapter' };
        await adapter.sendMessage(phone, message);
        return { sent: true };
    } catch (err) {
        return { sent: false, reason: err.message };
    }
}

// Cache corta (por corrida) de nombre de empresa por instance_id, mismo
// patrón que timezoneCache en reminderService.js.
async function getCompanyName(instanceId, cache) {
    if (cache.has(instanceId)) return cache.get(instanceId);
    const { data } = await db()
        .from('whatsapp_sessions')
        .select('company_name, owner_email')
        .eq('instance_id', instanceId)
        .maybeSingle();
    const info = { companyName: data?.company_name || null, ownerEmail: data?.owner_email || null };
    cache.set(instanceId, info);
    return info;
}

// --- Ítems 1, 3, 4: seguimiento de leads por temperatura/inactividad ---

async function checkLeadEngagement(tenantIds, sessionCache) {
    const cutoffCold = new Date(Date.now() - RULES.COLD_LEAD_DAYS * 86400000).toISOString();
    const cutoffHot = new Date(Date.now() - RULES.HOT_STALLED_DAYS * 86400000).toISOString();
    const cutoffWarm = new Date(Date.now() - RULES.WARM_NURTURE_DAYS * 86400000).toISOString();
    const cooldownCutoff = new Date(Date.now() - RULES.FOLLOWUP_COOLDOWN_DAYS * 86400000).toISOString();

    const { data: leads, error } = await db()
        .from('leads')
        .select('id, tenant_id, instance_id, remote_jid, phone, name, temperature, last_message_at, last_followup_at, followup_count')
        .in('tenant_id', tenantIds)
        .not('last_message_at', 'is', null)
        .lt('followup_count', RULES.MAX_FOLLOWUP_COUNT)
        .or(`last_followup_at.is.null,last_followup_at.lt.${cooldownCutoff}`)
        .limit(200);

    if (error) {
        console.error('[FollowUpAgent] Error consultando leads:', error.message);
        return;
    }

    for (const lead of leads || []) {
        const temp = (lead.temperature || '').toLowerCase();
        let reason = null;
        if (temp === 'cold' && lead.last_message_at < cutoffCold) {
            reason = 'Lead frío hace varios días, re-enganchar con interés genuino';
        } else if (temp === 'hot' && lead.last_message_at < cutoffHot) {
            reason = 'Lead caliente que se estancó sin convertir, insistir con valor sin ser pesado';
        } else if (temp === 'warm' && lead.last_message_at < cutoffWarm) {
            reason = 'Lead tibio, nutrir con contenido de valor, sin venta directa';
        }
        if (!reason) continue;

        const phone = String(lead.phone || (lead.remote_jid || '').split('@')[0]).replace(/\D/g, '');
        if (!phone) continue;

        const { companyName } = await getCompanyName(lead.instance_id, sessionCache);
        const message = await draftFollowUpMessage({ reason, leadName: lead.name, companyName });
        if (!message) continue;

        const result = await sendFollowUp({ tenantId: lead.tenant_id, instanceId: lead.instance_id, phone, message });
        await logCampaignJob({ tenantId: lead.tenant_id, instanceId: lead.instance_id, phone, message, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        if (result.sent) {
            await db().from('leads').update({
                last_followup_at: new Date().toISOString(),
                followup_count: (lead.followup_count || 0) + 1
            }).eq('id', lead.id);
        }
    }
}

// --- Ítems 8, 9, 10: seguimiento de citas (sin confirmar / no-show / cancelada) ---

async function checkAppointmentFollowUp(tenantIds, sessionCache) {
    const unconfirmedDeadline = new Date(Date.now() + RULES.APPOINTMENT_UNCONFIRMED_HOURS_BEFORE * 3600000).toISOString();

    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_name, customer_phone, start_time, status, followup_sent_at, services(name)')
        .in('tenant_id', tenantIds)
        .is('followup_sent_at', null)
        .or(`and(status.eq.pending,start_time.lte.${unconfirmedDeadline}),status.eq.no-show,status.eq.cancelled`)
        .limit(200);

    if (error) {
        console.error('[FollowUpAgent] Error consultando appointments:', error.message);
        return;
    }

    for (const apt of appts || []) {
        let reason;
        if (apt.status === 'pending') {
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
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName });
        if (!message) continue;

        const result = await sendFollowUp({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message });
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        if (result.sent) {
            await db().from('appointments').update({ followup_sent_at: new Date().toISOString() }).eq('id', apt.id);
        }
    }
}

// --- Ítem 19: escalar conversaciones pausadas sin respuesta humana ---

async function checkStaleEscalation(tenantIds, sessionCache) {
    const staleCutoff = new Date(Date.now() - RULES.STALE_HUMAN_ESCALATION_HOURS * 3600000).toISOString();

    const { data: paused, error } = await db()
        .from('conversation_states')
        .select('id, tenant_id, instance_id, remote_jid, paused_at, escalated_at')
        .in('tenant_id', tenantIds)
        .eq('is_bot_paused', true)
        .is('escalated_at', null)
        .lt('paused_at', staleCutoff)
        .limit(100);

    if (error) {
        console.error('[FollowUpAgent] Error consultando conversation_states:', error.message);
        return;
    }

    for (const conv of paused || []) {
        const { companyName, ownerEmail } = await getCompanyName(conv.instance_id, sessionCache);
        if (!ownerEmail) continue;

        const phone = (conv.remote_jid || '').split('@')[0];
        const hoursWaiting = Math.round((Date.now() - new Date(conv.paused_at).getTime()) / 3600000);

        await sendOwnerAlertEmail({
            to: ownerEmail,
            subject: `⏳ Cliente esperando respuesta hace ${hoursWaiting}h en ${companyName || 'tu negocio'}`,
            text: `Un cliente (${phone}) tiene la conversación pausada (esperando a una persona) hace ${hoursWaiting} horas sin respuesta.`,
            html: `<p>Un cliente (<strong>${phone}</strong>) tiene la conversación pausada (esperando a una persona) hace <strong>${hoursWaiting} horas</strong> sin respuesta.</p>`,
            tenantId: conv.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de escalado:', e.message));

        await db().from('conversation_states').update({ escalated_at: new Date().toISOString() }).eq('id', conv.id);
    }
}

// --- Ítem 18: resumen diario interno para el dueño ---

async function checkDailySummary(tenantIds, sessionCache) {
    const summaryCutoff = new Date(Date.now() - RULES.DAILY_SUMMARY_MIN_GAP_HOURS * 3600000).toISOString();

    // El filtro "todavía no se mandó resumen o ya pasó el gap" se aplica en
    // JS (no en la query) porque el volumen de tenants habilitados en esta
    // fase es bajo y simplifica evitar un `or()` sobre una columna recién
    // agregada.
    const { data: allSettings, error } = await db()
        .from('business_settings')
        .select('tenant_id, last_followup_summary_at')
        .in('tenant_id', tenantIds);

    if (error) {
        console.error('[FollowUpAgent] Error consultando business_settings para el resumen:', error.message);
        return;
    }

    for (const s of allSettings || []) {
        if (s.last_followup_summary_at && s.last_followup_summary_at > summaryCutoff) continue;

        const { data: instances } = await db()
            .from('whatsapp_sessions')
            .select('instance_id, company_name, owner_email')
            .eq('tenant_id', s.tenant_id)
            .limit(1);
        const session = instances?.[0];
        if (!session?.owner_email) continue;

        const [{ count: coldCount }, { count: apptCount }] = await Promise.all([
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).eq('temperature', 'cold'),
            db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).in('status', ['pending', 'no-show'])
        ]);

        await sendOwnerAlertEmail({
            to: session.owner_email,
            subject: `📋 Resumen diario de seguimiento -- ${session.company_name || 'tu negocio'}`,
            text: `Tenés ${coldCount || 0} leads fríos y ${apptCount || 0} turnos pendientes/no-show que el agente de seguimiento está gestionando.`,
            html: `<p>Tenés <strong>${coldCount || 0}</strong> leads fríos y <strong>${apptCount || 0}</strong> turnos pendientes/no-show que el agente de seguimiento está gestionando.</p>`,
            tenantId: s.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de resumen:', e.message));

        await db().from('business_settings').update({ last_followup_summary_at: new Date().toISOString() }).eq('tenant_id', s.tenant_id);
    }
}

async function processFollowUps() {
    return withLock(redis, 'followup_agent_processor', 300, async () => {
        const tenantIds = await getEnabledTenantIds();
        if (tenantIds.length === 0) return; // nadie contrató el upsell todavía

        const sessionCache = new Map();
        console.log(`[FollowUpAgent] Procesando ${tenantIds.length} tenant(s) con el agente habilitado...`);

        await checkLeadEngagement(tenantIds, sessionCache);
        await checkAppointmentFollowUp(tenantIds, sessionCache);
        await checkStaleEscalation(tenantIds, sessionCache);
        await checkDailySummary(tenantIds, sessionCache);
    });
}

let pollingInterval = null;
function startFollowUpProcessor(intervalMs = 6 * 60 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        processFollowUps().catch(e => console.error('[FollowUpAgent] Error en ciclo de procesamiento:', e.message));
    }, intervalMs);
    console.log(`[FollowUpAgent] Procesador de seguimiento iniciado (intervalo: ${intervalMs}ms)`);
}

function stopFollowUpProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[FollowUpAgent] Procesador de seguimiento detenido');
    }
}

module.exports = {
    processFollowUps,
    startFollowUpProcessor,
    stopFollowUpProcessor,
    // Exportado para testing con mocks, no para uso externo normal
    _internal: { checkLeadEngagement, checkAppointmentFollowUp, checkStaleEscalation, checkDailySummary, draftFollowUpMessage, sendFollowUp, RULES }
};

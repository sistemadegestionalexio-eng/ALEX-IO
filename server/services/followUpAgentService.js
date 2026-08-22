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
 * Soporta 3 proveedores de envío, cada uno con sus reglas:
 *   - baileys: texto libre siempre (no pasa por la API oficial de Meta).
 *   - 360dialog / meta / whatsapp_cloud (API oficial de WhatsApp Business):
 *     texto libre SOLO dentro de la ventana de 24hs desde el último mensaje
 *     del lead; fuera de esa ventana usa un Message Template pre-aprobado
 *     (business_settings.whatsapp_template_appointment_name /
 *     whatsapp_template_reengagement_name) con variables reales conocidas
 *     (nombre, empresa, servicio), nunca texto libre generado por IA dentro
 *     del template. Si el tenant no tiene el template configurado, se salta
 *     el envío y se loguea el motivo -- no manda nada que Meta rechazaría.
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
const { createApprovalToken } = require('../utils/followupApprovalToken');

const BACKEND_URL = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';

const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
// Fallback si Anthropic falla (13 julio 2026, mismo criterio que
// extractLeadInfo en alexBrain.js) -- antes, si Claude fallaba (key
// inválida, rate limit, lo que sea), la redacción/clasificación
// simplemente no pasaba, sin intentar otro proveedor.
const OPENAI_KEY = (process.env.OPENAI_API_KEY || '').trim();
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
    DAILY_SUMMARY_MIN_GAP_HOURS: 20, // evita duplicar el resumen si el ciclo corre varias veces al día

    // --- Fase 2 (11 julio 2026) ---
    REACTIVATION_INACTIVE_DAYS: 30,       // ítem 5: cliente convertido sin escribir hace cuánto
    BIRTHDAY_COOLDOWN_DAYS: 350,          // ítem 6: no saludar 2 veces el mismo año
    CROSS_SELL_DELAY_HOURS: 24,           // ítem 15: esperar 1 día tras el turno antes de ofrecer el relacionado
    REVIEW_REQUEST_DELAY_HOURS: 3,        // ítem 16: esperar a que termine el turno antes de pedir reseña
    RENEWAL_REMINDER_DAYS_BEFORE: 7,      // ítem 17: avisar renovación con cuántos días de anticipación
    RENEWAL_REMINDER_COOLDOWN_DAYS: 7,    // ítem 17: no repetir el aviso todos los días

    // --- Fase 3 (11 julio 2026) ---
    CHURN_ALERT_COOLDOWN_DAYS: 7,         // ítem 7: no re-alertar al dueño todos los días por el mismo lead
    POST_CONSULT_CHECKIN_DELAY_HOURS: 4,  // ítems 11+13+14: esperar a que termine el turno antes de encolar
    APPROVAL_QUEUE_EXPIRY_HOURS: 48       // Fase 3: si el dueño no responde, se descarta (coincide con el default de la tabla)
};

// Claves de RULES que un tenant puede pisar individualmente vía
// business_settings.followup_rules_overrides (migración 32, 2 agosto
// 2026 -- pedido explícito del dueño de poder ajustar el timing por
// negocio, no solo el tono). MAX_FOLLOWUP_COUNT/DAILY_SUMMARY_MIN_GAP_HOURS
// incluidas porque también son "reglas de negocio", no solo cutoffs de
// fecha. Cualquier clave fuera de esta lista se ignora al leer overrides
// (defensa contra que alguien meta un campo arbitrario en el JSONB).
const OVERRIDABLE_RULE_KEYS = Object.keys(RULES);

async function getRulesByTenant(tenantIds) {
    const map = {};
    for (const id of tenantIds) map[id] = { ...RULES };
    if (!tenantIds || tenantIds.length === 0) return map;

    try {
        const { data, error } = await db()
            .from('business_settings')
            .select('tenant_id, followup_rules_overrides')
            .in('tenant_id', tenantIds);
        if (error) throw error;

        for (const row of data || []) {
            const overrides = row.followup_rules_overrides || {};
            for (const key of OVERRIDABLE_RULE_KEYS) {
                const v = overrides[key];
                if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
                    map[row.tenant_id][key] = v;
                }
            }
        }
    } catch (e) {
        // Migración 32 puede no haber corrido todavía -- fail-safe a
        // los defaults globales en vez de romper el ciclo entero.
        console.warn('[FollowUpAgent] No se pudieron leer overrides de reglas, usando defaults:', e.message);
    }
    return map;
}

function rulesFor(rulesByTenant, tenantId) {
    return (rulesByTenant && rulesByTenant[tenantId]) || RULES;
}

// Para las queries batch (un solo SELECT cubriendo varios tenants a la
// vez, patrón ya establecido en este archivo por el volumen bajo de
// tenants habilitados) no se puede aplicar un cutoff distinto por
// tenant EN el SQL -- se usa el límite más laxo entre los tenants del
// lote (así el fetch no excluye de entrada a nadie con un valor propio
// más permisivo) y se vuelve a filtrar con precisión, por tenant, en el
// loop de JS de cada función.
function loosestBound(rulesByTenant, tenantIds, key, direction) {
    const values = tenantIds.map(id => rulesFor(rulesByTenant, id)[key]);
    return direction === 'min' ? Math.min(...values) : Math.max(...values);
}

// --- Helpers compartidos ---

async function getEnabledTenantIds() {
    const { data, error } = await db()
        .from('business_settings')
        .select('tenant_id, followup_agent_purchased')
        .eq('followup_agent_enabled', true);
    if (error) {
        console.error('[FollowUpAgent] Error leyendo tenants habilitados:', error.message);
        return [];
    }
    if (!data || data.length === 0) return [];

    // Defensa en profundidad: el toggle del dashboard (routes/followupDashboard.js)
    // ya bloquea prender esto sin haber comprado el addon, pero acá se
    // vuelve a chequear por si el addon se revoca DESPUÉS de que un
    // tenant lo prendió -- `followup_agent_enabled` se deja como
    // preferencia (no se borra silenciosamente), pero el cron no debe
    // seguir generando seguimientos para quien perdió el addon.
    const purchasedIds = data.filter(r => r.followup_agent_purchased).map(r => r.tenant_id);
    const needsPlanCheck = data.filter(r => !r.followup_agent_purchased).map(r => r.tenant_id);

    if (needsPlanCheck.length === 0) return purchasedIds;

    const { data: enterpriseUsers, error: usersErr } = await db()
        .from('users')
        .select('id')
        .in('id', needsPlanCheck)
        .eq('plan', 'ENTERPRISE');
    if (usersErr) {
        console.error('[FollowUpAgent] Error leyendo plan de tenants:', usersErr.message);
        return purchasedIds;
    }

    return [...purchasedIds, ...(enterpriseUsers || []).map(u => u.id)];
}

// 3 agosto 2026: el resumen diario (ítem 18, checkDailySummary) es un
// email interno al DUEÑO del negocio -- nunca le manda nada a un cliente
// -- a diferencia del resto del Agente de Seguimiento. El dueño pidió
// explícitamente que corra para TODOS los tenants, no solo los que
// compraron el addon pago (CLAUDE.md sección 95). Se resuelve contra
// `whatsapp_sessions` (no `business_settings`) porque ahí vive
// `owner_email` -- checkDailySummary igual se salta cualquier fila sin
// ese campo, así que no hace falta filtrarlo acá con precisión.
async function getAllTenantIdsForDailySummary() {
    const { data, error } = await db()
        .from('whatsapp_sessions')
        .select('tenant_id')
        .not('owner_email', 'is', null);
    if (error) {
        console.error('[FollowUpAgent] Error leyendo tenants para el resumen diario:', error.message);
        return [];
    }
    return [...new Set((data || []).map(r => r.tenant_id).filter(Boolean))];
}

async function draftFollowUpMessage({ reason, leadName, companyName, context, customPrompt }) {
    if (!ANTHROPIC_KEY && !OPENAI_KEY) {
        console.warn('[FollowUpAgent] Ni ANTHROPIC_API_KEY ni OPENAI_API_KEY configuradas, no se puede redactar. Saltando.');
        return null;
    }

    // 15 julio 2026: customPrompt (business_settings.followup_agent_prompt,
    // configurable desde el dashboard) se agrega como instrucciones de
    // tono/estilo ENCIMA de las reglas de formato fijas -- no las reemplaza,
    // para que un prompt de tenant no pueda saltarse el límite de caracteres
    // ni el "no inventes datos" (eso es seguridad, no personalidad).
    const systemPrompt = `Sos un asistente de re-enganche de clientes por WhatsApp para el negocio "${companyName || 'este negocio'}".
Redactá UN solo mensaje corto (máximo 300 caracteres), en español neutro, tono cordial y directo, sin markdown, con máximo 1 emoji.
No inventes datos que no te dieron (precios, fechas, promociones específicas) -- si no tenés ese dato, no lo menciones.
Respondé ÚNICAMENTE con el texto del mensaje final, sin comillas ni explicación.${customPrompt ? `\n\nINSTRUCCIONES ADICIONALES DE TONO/ESTILO DEL NEGOCIO:\n${customPrompt}` : ''}`;

    const userPayload = `Motivo del seguimiento: ${reason}
Nombre del cliente: ${leadName || 'sin nombre registrado (no lo inventes, saludá genérico)'}
Contexto adicional: ${context || 'ninguno'}`;

    if (ANTHROPIC_KEY) {
        try {
            const response = await axios.post('https://api.anthropic.com/v1/messages', {
                model: 'claude-sonnet-5',
                max_tokens: 150,
                // Sin thinking: esto es redacción corta y rápida, no una tarea que
                // se beneficie de razonamiento extendido -- lo apaga explícito
                // porque Sonnet 5 corre thinking adaptativo por default si se omite.
                thinking: { type: 'disabled' },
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
            console.warn('[FollowUpAgent] Falló la redacción con Claude, probando OpenAI:', err.response?.data?.error?.message || err.message);
        }
    }

    if (!OPENAI_KEY) return null;

    try {
        const response = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o-mini',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPayload }
            ],
            max_tokens: 150
        }, {
            headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'content-type': 'application/json' },
            timeout: 15000
        });
        return (response.data.choices?.[0]?.message?.content || '').trim();
    } catch (err) {
        console.error('[FollowUpAgent] Falló la redacción con OpenAI también:', err.response?.data?.error?.message || err.message);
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

// Proveedores que pasan por la API oficial de WhatsApp Business (360dialog,
// Meta Cloud API directo) -- les aplica la ventana de 24hs y requieren
// Message Template aprobado fuera de ella. Baileys no está acá porque no
// pasa por esa API en absoluto (ver hallazgo en CLAUDE.md sección 22).
const OFFICIAL_API_PROVIDERS = new Set(['360dialog', 'meta', 'whatsapp', 'whatsapp_cloud']);
const TWENTY_FOUR_HOURS_MS = 24 * 3600000;

// Cache corta (por corrida) de config de templates por tenant.
async function getTemplateConfig(tenantId, cache) {
    if (cache.has(tenantId)) return cache.get(tenantId);
    const { data } = await db()
        .from('business_settings')
        .select('whatsapp_template_appointment_name, whatsapp_template_reengagement_name, whatsapp_template_language, followup_agent_prompt')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const info = {
        appointmentTemplate: data?.whatsapp_template_appointment_name || null,
        reengagementTemplate: data?.whatsapp_template_reengagement_name || null,
        language: data?.whatsapp_template_language || 'es',
        // 15 julio 2026: prompt de tono/estilo personalizable por tenant para
        // draftFollowUpMessage() -- se cachea acá mismo (misma fila de
        // business_settings, mismo Map por tenantId) para no agregar una
        // query extra por cada lead procesado.
        customPrompt: data?.followup_agent_prompt || null
    };
    cache.set(tenantId, info);
    return info;
}

// 15 julio 2026: opt-out individual por lead ("Silenciar Lead" en el CRM).
// Se chequea acá, DENTRO de sendFollowUp() -- el único punto por el que
// pasan las 10 funciones de seguimiento para mandar un mensaje -- en vez de
// agregar el filtro en cada query de leads/appointments/conversation_states
// por separado (la mayoría de esas tablas ni siquiera tienen la columna).
// Matchea por remote_jid reconstruido o por leads.phone, lo que exista.
async function isLeadFollowUpOptedOut(tenantId, phone) {
    if (!phone) return false;
    try {
        const remoteJidGuess = `${phone}@s.whatsapp.net`;
        const { data, error } = await db()
            .from('leads')
            .select('followup_opt_out')
            .eq('tenant_id', tenantId)
            .or(`phone.eq.${phone},remote_jid.eq.${remoteJidGuess}`)
            .limit(1)
            .maybeSingle();
        if (error) {
            console.warn('[FollowUpAgent] Error chequeando opt-out de seguimiento:', error.message);
            return false; // fail-open: un error de query no debe trabar todo el envío
        }
        return !!data?.followup_opt_out;
    } catch (e) {
        console.warn('[FollowUpAgent] Excepción chequeando opt-out de seguimiento:', e.message);
        return false;
    }
}

function buildTemplateComponents(params) {
    return [{
        type: 'body',
        parameters: params.map(p => ({ type: 'text', text: String(p ?? '') }))
    }];
}

/**
 * Envía un mensaje de seguimiento respetando opt-out y la ventana de 24hs de
 * WhatsApp Business para los canales que pasan por la API oficial
 * (360dialog, Meta Cloud API):
 * - Baileys: siempre texto libre (no pasa por la API oficial de Meta).
 * - 360dialog / Meta Cloud: texto libre SOLO si `lastMessageAt` está dentro
 *   de las últimas 24hs; fuera de esa ventana usa un Message Template
 *   pre-aprobado (`templateName` + `templateParams`, llenando {{1}}, {{2}}...
 *   con datos reales conocidos, nunca texto libre generado por IA -- Meta
 *   rechaza contenido no aprobado dentro de un template). Si no hay
 *   `templateName` configurado para ese tenant (`business_settings.whatsapp_template_*`),
 *   se salta el envío y se loguea el motivo en vez de fallar en silencio.
 */
async function sendFollowUp({ tenantId, instanceId, phone, message, lastMessageAt, templateName, templateParams, templateLanguage }) {
    if (!phone) return { sent: false, reason: 'missing_phone' };

    const optedOut = await optOutService.isOptedOut(tenantId, 'whatsapp', phone);
    if (optedOut) return { sent: false, reason: 'opted_out' };

    if (await isLeadFollowUpOptedOut(tenantId, phone)) return { sent: false, reason: 'lead_followup_silenced' };

    const config = await loadInstanceConfig(instanceId);
    if (!config) return { sent: false, reason: 'no_instance_config' };

    const adapter = await getAdapterByInstanceId(instanceId);
    if (!adapter) return { sent: false, reason: 'no_adapter' };

    if (config.provider === 'baileys') {
        if (!message) return { sent: false, reason: 'missing_message' };
        try {
            await adapter.sendMessage(phone, message);
            return { sent: true, mode: 'free_text' };
        } catch (err) {
            return { sent: false, reason: err.message };
        }
    }

    if (!OFFICIAL_API_PROVIDERS.has(config.provider)) {
        console.warn(`[FollowUpAgent] Instancia ${instanceId} usa provider="${config.provider}", no soportado todavía (ni Baileys ni un proveedor oficial reconocido). Saltando.`);
        return { sent: false, reason: `unsupported_provider_${config.provider}` };
    }

    const withinWindow = lastMessageAt && (Date.now() - new Date(lastMessageAt).getTime()) < TWENTY_FOUR_HOURS_MS;
    if (withinWindow && message) {
        try {
            await adapter.sendMessage(phone, message);
            return { sent: true, mode: 'free_text_within_24h' };
        } catch (err) {
            return { sent: false, reason: err.message };
        }
    }

    if (!templateName) {
        console.warn(`[FollowUpAgent] Tenant ${tenantId} (provider ${config.provider}) fuera de la ventana de 24hs y sin template configurado en business_settings -- saltando.`);
        return { sent: false, reason: 'no_template_configured' };
    }

    const components = templateParams ? buildTemplateComponents(templateParams) : undefined;
    try {
        if (typeof adapter.sendTemplateMessage === 'function') {
            // Dialog360Service: sendTemplateMessage(phone, templateName, components, language)
            await adapter.sendTemplateMessage(phone, templateName, components || [], templateLanguage || 'es');
        } else if (typeof adapter.sendTemplate === 'function') {
            // WhatsAppCloudAPI: sendTemplate(to, templateName, languageCode, components)
            await adapter.sendTemplate(phone, templateName, templateLanguage || 'es', components);
        } else {
            return { sent: false, reason: 'adapter_has_no_template_method' };
        }
        return { sent: true, mode: 'template' };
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
        await logCampaignJob({ tenantId: lead.tenant_id, instanceId: lead.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        if (result.sent) {
            await db().from('leads').update({
                last_followup_at: new Date().toISOString(),
                followup_count: (lead.followup_count || 0) + 1
            }).eq('id', lead.id);
        }
    }
}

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
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${appointmentTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        if (result.sent) {
            await db().from('appointments').update({ followup_sent_at: new Date().toISOString() }).eq('id', apt.id);
        }
    }
}

// --- Ítem 19: escalar conversaciones pausadas sin respuesta humana ---

async function checkStaleEscalation(tenantIds, sessionCache, rulesByTenant) {
    const looseStaleCutoff = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'STALE_HUMAN_ESCALATION_HOURS', 'min') * 3600000).toISOString();

    const { data: paused, error } = await db()
        .from('conversation_states')
        .select('id, tenant_id, instance_id, remote_jid, paused_at, escalated_at')
        .in('tenant_id', tenantIds)
        .eq('is_bot_paused', true)
        .is('escalated_at', null)
        .lt('paused_at', looseStaleCutoff)
        .limit(100);

    if (error) {
        console.error('[FollowUpAgent] Error consultando conversation_states:', error.message);
        return;
    }

    for (const conv of paused || []) {
        const tr = rulesFor(rulesByTenant, conv.tenant_id);
        if (new Date(conv.paused_at).getTime() >= Date.now() - tr.STALE_HUMAN_ESCALATION_HOURS * 3600000) continue;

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

// 3 agosto 2026: pedido explícito del dueño -- "que no sea solo un bot
// sino un embudo completo de ventas": una sugerencia de NEGOCIO (no de
// texto de prompt) basada en la distribución real de temperatura de
// leads y en si los leads calientes efectivamente llegan a agendar un
// turno. Versión de reglas simples, sin IA -- con el volumen real de
// leads todavía bajo por tenant (confirmado contra la base real: la
// mayoría de los tenants tienen 1-4 leads en total), una sugerencia
// "inteligente" basada en estadística sería ruido, no señal. Reevaluar
// con IA cuando haya más volumen real por tenant (ver CLAUDE.md sección
// 97). Función pura, sin acceso a DB, para poder testearla aislada.
function getFunnelSuggestion({ totalLeads, coldCount, hotCount, totalApptCount }) {
    if (totalLeads === 0) {
        return 'Todavía no te llegó ningún lead. Confirmá que tu canal esté bien conectado y que los clientes tengan forma de encontrar tu bot (link, QR, difusión).';
    }
    // Muestra mínima para no sacar conclusiones de 1-2 leads sueltos.
    const MIN_SAMPLE = 5;
    const COLD_RATIO_THRESHOLD = 0.7;
    if (totalLeads >= MIN_SAMPLE && hotCount === 0 && (coldCount / totalLeads) >= COLD_RATIO_THRESHOLD) {
        return 'La mayoría de tus leads quedan fríos y ninguno se calienta. Podría ser útil revisar cómo comunicás tu oferta o precio -- muchos clientes preguntan y no vuelven a escribir.';
    }
    if (hotCount > 0 && totalApptCount === 0) {
        return `Tenés ${hotCount} lead${hotCount > 1 ? 's' : ''} caliente${hotCount > 1 ? 's' : ''} pero ningún turno agendado todavía. Puede ser el momento de revisar tu proceso de cierre -- ¿el bot está ofreciendo la llamada/turno de forma clara?`;
    }
    return null;
}

// 3 agosto 2026: pedido explícito del dueño -- avisar en el mail a los
// clientes que usan Baileys (WhatsApp Web/QR) si su bot quedó
// desconectado. `updateSessionStatus()` (sessionLifecycle.js) usa
// `'disconnected'` para un logout real y `fatal_error_<code>` cuando
// Baileys agota los reintentos automáticos (ver CLAUDE.md sección 87,
// bot "DR MIGUEL ANGEL LOPEZ" que estuvo 13 días caído sin que nadie lo
// notara) -- `'connecting'`/`'qr_ready'` son estados de transición
// normales, no ameritan alerta.
function isBaileysDisconnected(status) {
    return status === 'disconnected' || (typeof status === 'string' && status.startsWith('fatal_error'));
}

async function checkDailySummary(tenantIds, sessionCache, rulesByTenant) {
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
        const tr = rulesFor(rulesByTenant, s.tenant_id);
        const summaryCutoff = Date.now() - tr.DAILY_SUMMARY_MIN_GAP_HOURS * 3600000;
        if (s.last_followup_summary_at && new Date(s.last_followup_summary_at).getTime() > summaryCutoff) continue;

        const { data: instances } = await db()
            .from('whatsapp_sessions')
            .select('instance_id, company_name, owner_email')
            .eq('tenant_id', s.tenant_id)
            .limit(1);
        const session = instances?.[0];
        if (!session?.owner_email) continue;

        // 3 agosto 2026: el filtro original usaba 'cold' en minúscula --
        // `leadProcessor.js` siempre escribe la temperatura en MAYÚSCULA
        // (`COLD`/`WARM`/`HOT`), así que este contador nunca matcheaba
        // ningún lead real desde que se escribió (confirmado contra la
        // base real: 0 con 'cold', 23 con 'COLD'). Corregido, y se agrega
        // el conteo de leads calientes -- pedido explícito del dueño.
        const [{ count: coldCount }, { count: hotCount }, { count: apptCount }, { count: totalLeadsCount }, { count: totalApptCount }] = await Promise.all([
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).eq('temperature', 'COLD'),
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).eq('temperature', 'HOT'),
            db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id).in('status', ['pending', 'no-show']),
            db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id),
            // Sin filtro de status -- a diferencia de `apptCount` de arriba
            // (pendientes/no-show, para la línea de seguimiento), acá se
            // necesita saber si ALGUNA VEZ se agendó un turno, sin importar
            // su estado actual, para juzgar si los leads calientes están
            // convirtiendo a una llamada real.
            db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', s.tenant_id)
        ]);

        const funnelSuggestion = getFunnelSuggestion({
            totalLeads: totalLeadsCount || 0,
            coldCount: coldCount || 0,
            hotCount: hotCount || 0,
            totalApptCount: totalApptCount || 0
        });
        const funnelLine = funnelSuggestion ? `\n\n💡 ${funnelSuggestion}` : '';
        const funnelHtml = funnelSuggestion ? `<p>💡 ${funnelSuggestion}</p>` : '';

        // Chequea TODAS las instancias Baileys del tenant (no solo la
        // primera, dado que un tenant Enterprise puede tener varios bots
        // -- sección 36, multi-bot real) -- cualquiera desconectada dispara
        // el aviso.
        const { data: baileysSessions } = await db()
            .from('whatsapp_sessions')
            .select('instance_id, status')
            .eq('tenant_id', s.tenant_id)
            .eq('provider', 'baileys');
        const disconnectedCount = (baileysSessions || []).filter(b => isBaileysDisconnected(b.status)).length;
        const disconnectedLine = disconnectedCount > 0
            ? `\n\n⚠️ ${disconnectedCount > 1 ? `${disconnectedCount} de tus bots de WhatsApp están desconectados` : 'Tu bot de WhatsApp está desconectado'} y no está respondiendo a tus clientes -- entrá a tu panel y volvé a escanear el código QR para reconectarlo.`
            : '';
        const disconnectedHtml = disconnectedCount > 0
            ? `<p>⚠️ ${disconnectedCount > 1 ? `<strong>${disconnectedCount}</strong> de tus bots de WhatsApp están desconectados` : '<strong>Tu bot de WhatsApp está desconectado</strong>'} y no está respondiendo a tus clientes -- entrá a tu panel y volvé a escanear el código QR para reconectarlo.</p>`
            : '';

        // "sugiriendo los cambios del prompt maestro" -- si el loop de
        // aprendizaje continuo (Fase B, promptRefinementService.js) ya
        // dejó una sugerencia de prompt esperando revisión para algún bot
        // de este tenant, se menciona acá en vez de mandar un email
        // aparte -- el dueño la aprueba/rechaza desde el mismo lugar de
        // siempre (ConfigTab -> Regenerar Kernel / PromptRefinementPanel,
        // o el link firmado que ya manda promptRefinementService.js).
        const { data: pendingRefinements } = await db()
            .from('prompt_refinement_queue')
            .select('id')
            .eq('tenant_id', s.tenant_id)
            .eq('status', 'pending');
        const refinementCount = pendingRefinements?.length || 0;

        const refinementLine = refinementCount > 0
            ? `\n\n🧠 Alex IO detectó ${refinementCount} sugerencia${refinementCount > 1 ? 's' : ''} de mejora para el prompt de tu bot, basada en conversaciones reales -- revisala en tu panel de ALEX IO.`
            : '';
        const refinementHtml = refinementCount > 0
            ? `<p>🧠 Alex IO detectó <strong>${refinementCount}</strong> sugerencia${refinementCount > 1 ? 's' : ''} de mejora para el prompt de tu bot, basada en conversaciones reales -- revisala en tu panel de ALEX IO.</p>`
            : '';

        await sendOwnerAlertEmail({
            to: session.owner_email,
            subject: disconnectedCount > 0
                ? `⚠️ Tu bot de WhatsApp está desconectado -- ${session.company_name || 'tu negocio'}`
                : `📋 Resumen diario de seguimiento -- ${session.company_name || 'tu negocio'}`,
            text: `${disconnectedCount > 0 ? disconnectedLine.trim() + '\n\n' : ''}Tenés ${hotCount || 0} leads calientes, ${coldCount || 0} leads fríos y ${apptCount || 0} turnos pendientes/no-show que el agente de seguimiento está gestionando.${refinementLine}${funnelLine}`,
            html: `${disconnectedCount > 0 ? disconnectedHtml : ''}<p>Tenés <strong>${hotCount || 0}</strong> leads calientes, <strong>${coldCount || 0}</strong> leads fríos y <strong>${apptCount || 0}</strong> turnos pendientes/no-show que el agente de seguimiento está gestionando.</p>${refinementHtml}${funnelHtml}`,
            tenantId: s.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de resumen:', e.message));

        await db().from('business_settings').update({ last_followup_summary_at: new Date().toISOString() }).eq('tenant_id', s.tenant_id);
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
        await logCampaignJob({ tenantId: lead.tenant_id, instanceId: lead.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        if (result.sent) {
            await db().from('leads').update({ last_followup_at: new Date().toISOString() }).eq('id', lead.id);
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
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${appointmentTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        if (result.sent) {
            await db().from('appointments').update({ followup_sent_at: new Date().toISOString() }).eq('id', apt.id);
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
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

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
        await logCampaignJob({ tenantId: apt.tenant_id, instanceId: apt.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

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
        await logCampaignJob({ tenantId: sub.tenant_id, instanceId: lead.instance_id, phone, message: message || `[template:${reengagementTemplate}]`, status: result.sent ? 'sent' : 'skipped', error: result.reason });

        await db().from('customer_subscriptions').update({ last_renewal_reminder_at: new Date().toISOString() }).eq('id', sub.id);
    }
}

// --- Ítem 7 (Fase 3): detección de intención de baja -- SOLO alerta
// interna al dueño, nunca le escribe directo al lead. Usa la tabla real
// `messages` (tenant_id + remote_jid + direction, confirmado por grep en
// whatsappSaas.js -- no la `conversations`/`messages` de SaaS_Schema.sql,
// que es un diseño viejo sin uso real). ---

async function classifyChurnRisk(recentInboundTexts, companyName) {
    if ((!ANTHROPIC_KEY && !OPENAI_KEY) || !recentInboundTexts || recentInboundTexts.length === 0) return null;

    const systemPrompt = `Sos un analista que revisa los últimos mensajes de un cliente de WhatsApp para "${companyName || 'este negocio'}" y evalúa si muestra señales CLARAS de querer irse/cancelar/dejar de ser cliente.
Respondé ÚNICAMENTE con JSON estricto, sin texto adicional ni markdown:
{"at_risk": true|false, "reason": "string corto explicando por qué, o null si at_risk es false"}
Marcá at_risk=true SOLO ante señales claras (queja explícita, pedido de cancelación, comparación negativa con la competencia). No marques true por tono neutral o dudas normales.`;

    const userPayload = `Últimos mensajes del cliente (más antiguo primero, más reciente al final):\n${recentInboundTexts.map(t => `- ${t}`).join('\n')}`;

    if (ANTHROPIC_KEY) {
        try {
            const response = await axios.post('https://api.anthropic.com/v1/messages', {
                model: 'claude-sonnet-5',
                max_tokens: 150,
                thinking: { type: 'disabled' },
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
            let text = (response.data.content[0].text || '').trim();
            text = text.replace(/^```(json)?\n/, '').replace(/\n```$/, '').trim();
            return JSON.parse(text);
        } catch (err) {
            console.warn('[FollowUpAgent] Falló la clasificación con Claude, probando OpenAI:', err.response?.data?.error?.message || err.message);
        }
    }

    if (!OPENAI_KEY) return null;

    try {
        const response = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o-mini',
            messages: [
                { role: 'system', content: systemPrompt + '\nDevolvé SOLO el JSON, sin markdown.' },
                { role: 'user', content: userPayload }
            ],
            max_tokens: 150,
            temperature: 0
        }, {
            headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'content-type': 'application/json' },
            timeout: 15000
        });
        let text = (response.data.choices?.[0]?.message?.content || '').trim();
        text = text.replace(/^```(json)?\n/, '').replace(/\n```$/, '').trim();
        return JSON.parse(text);
    } catch (err) {
        console.error('[FollowUpAgent] Falló la clasificación con OpenAI también:', err.response?.data?.error?.message || err.message);
        return null;
    }
}

async function checkChurnIntent(tenantIds, sessionCache, rulesByTenant) {
    const looseChurnCooldownCutoff = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'CHURN_ALERT_COOLDOWN_DAYS', 'min') * 86400000).toISOString();
    const recentActivityCutoff = new Date(Date.now() - 3 * 86400000).toISOString();

    const { data: leads, error } = await db()
        .from('leads')
        .select('id, tenant_id, instance_id, remote_jid, name, last_message_at, churn_alerted_at')
        .in('tenant_id', tenantIds)
        .gte('last_message_at', recentActivityCutoff)
        .or(`churn_alerted_at.is.null,churn_alerted_at.lt.${looseChurnCooldownCutoff}`)
        .limit(100);

    if (error) {
        console.error('[FollowUpAgent] Error consultando leads para intención de baja:', error.message);
        return;
    }

    for (const lead of leads || []) {
        const tr = rulesFor(rulesByTenant, lead.tenant_id);
        if (lead.churn_alerted_at && new Date(lead.churn_alerted_at).getTime() >= Date.now() - tr.CHURN_ALERT_COOLDOWN_DAYS * 86400000) continue;

        const { data: recentMessages } = await db()
            .from('messages')
            .select('content')
            .eq('tenant_id', lead.tenant_id)
            .eq('remote_jid', lead.remote_jid)
            .eq('direction', 'INBOUND')
            .order('created_at', { ascending: false })
            .limit(5);

        const texts = (recentMessages || []).map(m => m.content).filter(Boolean).reverse();
        if (texts.length === 0) continue;

        const { companyName, ownerEmail } = await getCompanyName(lead.instance_id, sessionCache);
        if (!ownerEmail) continue;

        const classification = await classifyChurnRisk(texts, companyName);
        if (!classification) continue; // falló la clasificación -- reintentar el próximo ciclo, no marcar como evaluado

        if (!classification.at_risk) {
            await db().from('leads').update({ churn_alerted_at: new Date().toISOString() }).eq('id', lead.id);
            continue;
        }

        await sendOwnerAlertEmail({
            to: ownerEmail,
            subject: `⚠️ Posible intención de baja -- ${lead.name || 'un cliente'} en ${companyName || 'tu negocio'}`,
            text: `${lead.name || 'Un cliente'} mostró señales de querer irse: ${classification.reason}. Te recomendamos contactarlo antes de perderlo.`,
            html: `<p><strong>${lead.name || 'Un cliente'}</strong> mostró señales de querer irse: ${classification.reason}</p><p>Te recomendamos contactarlo antes de perderlo.</p>`,
            tenantId: lead.tenant_id
        }).catch(e => console.error('[FollowUpAgent] Falló email de intención de baja:', e.message));

        await db().from('leads').update({ churn_alerted_at: new Date().toISOString() }).eq('id', lead.id);
    }
}

// --- Ítems 11+13+14 consolidados (Fase 3): post-consulta / seguimiento
// clínico / NPS -- mismo disparador (cita completada), mismo contenido de
// fondo (¿cómo te fue? + calificación). NO se manda solo -- se encola
// para que el dueño apruebe (server/routes/followupApproval.js) porque
// toca la experiencia clínica/de satisfacción del cliente. ---

async function enqueueApproval({ tenantId, itemType, leadId, appointmentId, instanceId, phone, draftMessage, templateName, lastMessageAt, ownerEmail, companyName, expiresHours }) {
    const insertPayload = {
        tenant_id: tenantId,
        item_type: itemType,
        lead_id: leadId || null,
        appointment_id: appointmentId || null,
        instance_id: instanceId,
        phone,
        draft_message: draftMessage || null,
        template_name: templateName || null,
        last_message_at: lastMessageAt || null
    };
    // Solo se fija explícito si viene un override -- sin esto, se deja
    // que corra el default de la tabla (48hs), igual que siempre.
    if (typeof expiresHours === 'number' && expiresHours > 0) {
        insertPayload.expires_at = new Date(Date.now() + expiresHours * 3600000).toISOString();
    }

    const { data: inserted, error } = await db()
        .from('followup_approval_queue')
        .insert(insertPayload)
        .select('id')
        .single();

    if (error || !inserted) {
        console.error('[FollowUpAgent] No se pudo encolar para aprobación:', error?.message);
        return { queued: false, reason: error?.message };
    }

    if (!ownerEmail) {
        console.warn(`[FollowUpAgent] Tenant ${tenantId} no tiene owner_email -- el mensaje quedó encolado pero nadie lo va a ver para aprobarlo.`);
        return { queued: true, notified: false };
    }

    const approveUrl = `${BACKEND_URL}/api/followup-approval/${createApprovalToken(inserted.id, 'approve')}/approve`;
    const rejectUrl = `${BACKEND_URL}/api/followup-approval/${createApprovalToken(inserted.id, 'reject')}/reject`;
    const preview = draftMessage || `[template: ${templateName}]`;

    await sendOwnerAlertEmail({
        to: ownerEmail,
        subject: `📝 Mensaje para aprobar -- ${companyName || 'tu negocio'}`,
        text: `El agente de seguimiento preparó este mensaje:\n"${preview}"\n\nAprobar y enviar: ${approveUrl}\nDescartar: ${rejectUrl}\n\nSi no respondés en 48hs, no se envía nada.`,
        html: `<p>El agente de seguimiento preparó este mensaje:</p><blockquote>${preview}</blockquote><p><a href="${approveUrl}">✅ Aprobar y enviar</a> &nbsp;|&nbsp; <a href="${rejectUrl}">❌ Descartar</a></p><p style="color:#888;font-size:0.9em">Si no respondés en 48hs, no se envía nada.</p>`,
        tenantId
    }).catch(e => console.error('[FollowUpAgent] Falló email de aprobación:', e.message));

    return { queued: true, notified: true };
}

/**
 * Resuelve un ítem de la cola de aprobación (approve/reject). Compartida
 * entre el flujo público por email (routes/followupApproval.js, sin
 * sesión, seguridad vía token HMAC) y el flujo autenticado del dashboard
 * (routes/followupDashboard.js, con JWT) para no duplicar la lógica de
 * expiración/opt-out/envío en dos lugares.
 *
 * `expectedTenantId` es opcional: el flujo del dashboard lo pasa para
 * confirmar que el ítem pertenece al tenant logueado antes de tocarlo; el
 * flujo por token no lo necesita porque el token YA prueba autorización
 * (está firmado con el queueId específico).
 */
async function resolveApprovalById(queueId, action, { expectedTenantId } = {}) {
    const { data: item, error } = await db()
        .from('followup_approval_queue')
        .select('*')
        .eq('id', queueId)
        .maybeSingle();

    if (error || !item) {
        return { ok: false, code: 'not_found' };
    }

    if (expectedTenantId && item.tenant_id !== expectedTenantId) {
        return { ok: false, code: 'not_found' }; // no revelar que existe en otro tenant
    }

    if (item.status !== 'pending') {
        return { ok: true, code: 'already_resolved', status: item.status };
    }

    if (new Date(item.expires_at) < new Date()) {
        await db().from('followup_approval_queue').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'expired' };
    }

    if (action === 'reject') {
        await db().from('followup_approval_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: true, code: 'rejected' };
    }

    // Aprobar: mandar de verdad, respetando opt-out (puede haber cambiado
    // entre que se encoló y que se aprueba) y la ventana de 24hs/template
    // real (puede haber pasado tiempo desde que se encoló) -- se reusa
    // sendFollowUp() en vez de reimplementar el envío.
    const optedOut = await optOutService.isOptedOut(item.tenant_id, 'whatsapp', item.phone);
    if (optedOut) {
        await db().from('followup_approval_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'opted_out' };
    }

    const result = await sendFollowUp({
        tenantId: item.tenant_id,
        instanceId: item.instance_id,
        phone: item.phone,
        message: item.draft_message,
        lastMessageAt: item.last_message_at,
        templateName: item.template_name,
        templateParams: item.template_params || undefined,
        templateLanguage: 'es'
    });

    if (!result.sent) {
        return { ok: false, code: 'send_failed', reason: result.reason };
    }

    await db().from('followup_approval_queue').update({ status: 'sent', resolved_at: new Date().toISOString() }).eq('id', item.id);
    return { ok: true, code: 'sent' };
}

async function checkPostConsultCheckIn(tenantIds, sessionCache, templateCache, rulesByTenant) {
    const looseDelayDeadline = new Date(Date.now() - loosestBound(rulesByTenant, tenantIds, 'POST_CONSULT_CHECKIN_DELAY_HOURS', 'min') * 3600000).toISOString();

    const { data: appts, error } = await db()
        .from('appointments')
        .select('id, tenant_id, instance_id, customer_id, customer_name, customer_phone, start_time, status, checkin_queued_at, services(name), leads:customer_id(last_message_at)')
        .in('tenant_id', tenantIds)
        .eq('status', 'confirmed')
        .lt('start_time', looseDelayDeadline)
        .is('checkin_queued_at', null)
        .limit(200);

    if (error) {
        console.error('[FollowUpAgent] Error consultando check-ins post-consulta:', error.message);
        return;
    }

    for (const apt of appts || []) {
        const tr = rulesFor(rulesByTenant, apt.tenant_id);
        if (new Date(apt.start_time).getTime() >= Date.now() - tr.POST_CONSULT_CHECKIN_DELAY_HOURS * 3600000) continue;

        const phone = String(apt.customer_phone || '').replace(/\D/g, '');
        if (!phone) continue;

        const optedOut = await optOutService.isOptedOut(apt.tenant_id, 'whatsapp', phone);
        if (optedOut) {
            await db().from('appointments').update({ checkin_queued_at: new Date().toISOString() }).eq('id', apt.id);
            continue;
        }

        const { companyName, ownerEmail } = await getCompanyName(apt.instance_id, sessionCache);
        const reason = `Preguntarle cómo le fue con su ${apt.services?.name || 'turno'}, tono cálido, y pedirle que califique la experiencia del 1 al 10 en el mismo mensaje`;
        const { customPrompt } = await getTemplateConfig(apt.tenant_id, templateCache);
        const message = await draftFollowUpMessage({ reason, leadName: apt.customer_name, companyName, customPrompt });

        if (message) {
            await enqueueApproval({
                tenantId: apt.tenant_id,
                itemType: 'post_consult_checkin',
                leadId: apt.customer_id,
                appointmentId: apt.id,
                instanceId: apt.instance_id,
                phone,
                draftMessage: message,
                lastMessageAt: apt.leads?.last_message_at || null,
                ownerEmail,
                companyName,
                expiresHours: tr.APPROVAL_QUEUE_EXPIRY_HOURS
            });
        }

        await db().from('appointments').update({ checkin_queued_at: new Date().toISOString() }).eq('id', apt.id);
    }
}

async function processFollowUps() {
    return withLock(redis, 'followup_agent_processor', 300, async () => {
        // 3 agosto 2026: el resumen diario corre para TODOS los tenants
        // (email interno al dueño, no addon) -- se ejecuta ANTES del early
        // return de abajo para que siga corriendo incluso si nadie tiene el
        // Agente de Seguimiento contratado todavía.
        const summaryTenantIds = await getAllTenantIdsForDailySummary();
        if (summaryTenantIds.length > 0) {
            const summaryRules = await getRulesByTenant(summaryTenantIds);
            await checkDailySummary(summaryTenantIds, new Map(), summaryRules)
                .catch(e => console.error('[FollowUpAgent] Error en resumen diario global:', e.message));
        }

        const tenantIds = await getEnabledTenantIds();
        if (tenantIds.length === 0) return; // nadie contrató el upsell todavía

        const sessionCache = new Map();
        const templateCache = new Map();
        // Una sola lectura de overrides por ciclo -- 2 agosto 2026, ver
        // CLAUDE.md sección 90/91 -- en vez de que cada check() consulte
        // business_settings.followup_rules_overrides por su cuenta.
        const rulesByTenant = await getRulesByTenant(tenantIds);
        console.log(`[FollowUpAgent] Procesando ${tenantIds.length} tenant(s) con el agente habilitado...`);

        await checkLeadEngagement(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkAppointmentFollowUp(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkStaleEscalation(tenantIds, sessionCache, rulesByTenant);

        // Fase 2 (11 julio 2026)
        await checkSpecialDates(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkPeriodicControls(tenantIds, sessionCache, templateCache);
        await checkCrossSell(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkReviewRequest(tenantIds, sessionCache, templateCache, rulesByTenant);
        await checkRenewalAlert(tenantIds, sessionCache, templateCache, rulesByTenant);

        // Fase 3 (11 julio 2026)
        await checkChurnIntent(tenantIds, sessionCache, rulesByTenant);
        await checkPostConsultCheckIn(tenantIds, sessionCache, templateCache, rulesByTenant);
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
    // sendFollowUp se exporta de verdad (no solo bajo _internal) porque
    // server/routes/followupApproval.js lo reusa al resolver un click de
    // aprobar -- así respeta la misma lógica de ventana de 24hs/template
    // en vez de reimplementar el envío.
    sendFollowUp,
    // Compartida entre el flujo público por email (followupApproval.js) y
    // el flujo autenticado del dashboard (followupDashboard.js).
    resolveApprovalById,
    // Usados por followupDashboard.js para mostrar/guardar los overrides
    // de timing por tenant (2 agosto 2026).
    getRulesByTenant,
    RULES,
    OVERRIDABLE_RULE_KEYS,
    // 21 agosto 2026: reusados por campaignQueueService.js para que las
    // campañas de Growth también respeten el catálogo de templates ya
    // configurado por tenant en vez de mandar siempre texto libre fuera
    // de la ventana de 24hs (ver informe de sesión, hallazgo de Campañas).
    getTemplateConfig,
    buildTemplateComponents,
    // Exportado para testing con mocks, no para uso externo normal
    _internal: {
        checkLeadEngagement, checkAppointmentFollowUp, checkStaleEscalation, checkDailySummary,
        checkSpecialDates, checkPeriodicControls, checkCrossSell, checkReviewRequest, checkRenewalAlert,
        checkChurnIntent, checkPostConsultCheckIn, classifyChurnRisk, enqueueApproval,
        draftFollowUpMessage, sendFollowUp, getTemplateConfig, buildTemplateComponents, RULES,
        getRulesByTenant, rulesFor, loosestBound, OVERRIDABLE_RULE_KEYS,
        getAllTenantIdsForDailySummary, getFunnelSuggestion, isBaileysDisconnected
    }
};

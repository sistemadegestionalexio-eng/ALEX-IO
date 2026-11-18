/**
 * server/services/followUp/followUpHelpers.js
 *
 * Extraído de followUpAgentService.js (refactor de estructura, cero
 * cambio de comportamiento) -- funciones de utilidad compartidas por
 * las 11 funciones checkXxx() del Agente de Seguimiento: reglas por
 * tenant, cache de nombre de empresa/config de templates, redacción de
 * mensajes vía IA, envío real respetando opt-out y la ventana de 24hs
 * de WhatsApp Business, clasificación de riesgo de baja.
 *
 * Ver server/services/followUpAgentService.js (el orquestador) para el
 * contexto completo del Agente de Seguimiento.
 */
const { supabase, supabaseAdmin } = require('../supabaseClient');
const { getAdapterByInstanceId } = require('../adapterFactory');
const { loadInstanceConfig } = require('../instanceLoader');
const optOutService = require('../optOutService');
const { callSequentialFallback, stripJsonFences } = require('../llmProviderCaller');
const { FALLBACK_CHAINS } = require('../../config/aiModels');
const { logAgentAction } = require('../../utils/agentActionLog');

// Últimos 4 dígitos solamente -- mismo criterio de no exponer de más que
// last4OfCredential() en Wolf, acá aplicado al teléfono del cliente final.
function maskPhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    return digits.length > 4 ? `***${digits.slice(-4)}` : digits;
}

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

    // Sin thinking: esto es redacción corta y rápida, no una tarea que se
    // beneficie de razonamiento extendido -- lo apaga explícito porque
    // Sonnet 5 corre thinking adaptativo por default si se omite.
    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI,
        systemPrompt,
        userPayload,
        { maxTokens: 150, timeout: 15000 }
    );

    if (!result) {
        console.error('[FollowUpAgent] Falló la redacción con Claude y con OpenAI -- ningún proveedor disponible.');
        return null;
    }
    return result.text;
}

async function logCampaignJob({ tenantId, instanceId, phone, message, status, error }) {
    try {
        // 18 nov 2026 (A18, tanda 2): nunca chequeaba `error` -- el insert
        // "fallaba" en silencio (el catch de abajo solo atrapa excepciones
        // reales, no un {error} resuelto por el cliente de Supabase).
        const { error: insertErr } = await db().from('campaign_jobs').insert({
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
        if (insertErr) throw insertErr;
    } catch (e) {
        console.error('[FollowUpAgent] No se pudo loguear en campaign_jobs:', {
            message: e.message, code: e.code, details: e.details, hint: e.hint
        });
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

    // 17 nov 2026 (CP1, ampliado): failClosed -- un seguimiento es un envío
    // proactivo igual que una campaña, mismo riesgo de escribirle a alguien
    // que pidió la baja si no se puede verificar. `deferred: true` le dice
    // a los 7 callers (followUpAppointmentChecks/SalesChecks/Approval) que
    // esto no es un "sent" ni un "skipped" real -- se reintenta solo en la
    // próxima corrida porque no se marca como procesado.
    let optedOut;
    try {
        optedOut = await optOutService.isOptedOut(tenantId, 'whatsapp', phone, { failClosed: true });
    } catch (e) {
        console.warn(`[FollowUpAgent] Opt-out no verificable para +${phone} (se reintenta en la próxima corrida): ${e.message}`);
        return { sent: false, reason: 'optout_check_failed', deferred: true };
    }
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
            logAgentAction({ tenantId, agentName: 'seguimiento', actionType: 'whatsapp_sent', target: maskPhone(phone), summary: message.slice(0, 200), metadata: { mode: 'free_text' } });
            return { sent: true, mode: 'free_text' };
        } catch (err) {
            logAgentAction({ tenantId, agentName: 'seguimiento', actionType: 'whatsapp_sent', target: maskPhone(phone), status: 'failed', summary: err.message });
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
            logAgentAction({ tenantId, agentName: 'seguimiento', actionType: 'whatsapp_sent', target: maskPhone(phone), summary: message.slice(0, 200), metadata: { mode: 'free_text_within_24h' } });
            return { sent: true, mode: 'free_text_within_24h' };
        } catch (err) {
            logAgentAction({ tenantId, agentName: 'seguimiento', actionType: 'whatsapp_sent', target: maskPhone(phone), status: 'failed', summary: err.message });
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
        logAgentAction({ tenantId, agentName: 'seguimiento', actionType: 'whatsapp_sent', target: maskPhone(phone), summary: `Template: ${templateName}`, metadata: { mode: 'template', templateName } });
        return { sent: true, mode: 'template' };
    } catch (err) {
        logAgentAction({ tenantId, agentName: 'seguimiento', actionType: 'whatsapp_sent', target: maskPhone(phone), status: 'failed', summary: err.message, metadata: { templateName } });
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

async function classifyChurnRisk(recentInboundTexts, companyName) {
    if (!recentInboundTexts || recentInboundTexts.length === 0) return null;

    const systemPrompt = `Sos un analista que revisa los últimos mensajes de un cliente de WhatsApp para "${companyName || 'este negocio'}" y evalúa si muestra señales CLARAS de querer irse/cancelar/dejar de ser cliente.
Respondé ÚNICAMENTE con JSON estricto, sin texto adicional ni markdown:
{"at_risk": true|false, "reason": "string corto explicando por qué, o null si at_risk es false"}
Marcá at_risk=true SOLO ante señales claras (queja explícita, pedido de cancelación, comparación negativa con la competencia). No marques true por tono neutral o dudas normales.`;

    const userPayload = `Últimos mensajes del cliente (más antiguo primero, más reciente al final):\n${recentInboundTexts.map(t => `- ${t}`).join('\n')}`;

    // temperature:0 solo aplica a la llamada de OpenAI -- callClaude ignora
    // cualquier opción que no reconoce (Sonnet 5 rechaza temperature no-default).
    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI,
        systemPrompt,
        userPayload,
        { maxTokens: 150, timeout: 15000, jsonMode: true, temperature: 0 }
    );

    if (!result) {
        console.error('[FollowUpAgent] Falló la clasificación con Claude y con OpenAI -- ningún proveedor disponible.');
        return null;
    }

    try {
        return JSON.parse(stripJsonFences(result.text));
    } catch (err) {
        console.error(`[FollowUpAgent] Respuesta de ${result.provider} no es JSON válido:`, err.message);
        return null;
    }
}

module.exports = {
    RULES,
    OVERRIDABLE_RULE_KEYS,
    getRulesByTenant,
    rulesFor,
    loosestBound,
    getEnabledTenantIds,
    getAllTenantIdsForDailySummary,
    draftFollowUpMessage,
    logCampaignJob,
    getTemplateConfig,
    isLeadFollowUpOptedOut,
    buildTemplateComponents,
    sendFollowUp,
    getCompanyName,
    classifyChurnRisk
};

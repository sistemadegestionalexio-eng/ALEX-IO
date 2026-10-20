/**
 * server/services/whatsapp/ownerAssistantService.js
 *
 * Asistente interno del dueño de cada tenant -- si el número que le
 * escribe al bot Baileys coincide con business_settings.owner_admin_phone
 * (cargado por el propio tenant, ver FollowUpPanel.jsx), el mensaje NO
 * pasa por el flujo normal de cliente (nunca llega a alexBrain con el
 * prompt de ventas del negocio) -- se desvía acá.
 *
 * Restringido a Baileys en v1, enganchado desde handleQRMessage()
 * (services/whatsappSaas.js) -- no toca messageRouter.js (el pipeline
 * compartido de Telegram/LINE/Discord/Meta/WebChat).
 */
const { supabase, supabaseAdmin } = require('../supabaseClient');
const { callSequentialFallback } = require('../llmProviderCaller');
const { FALLBACK_CHAINS } = require('../../config/aiModels');

const db = () => supabaseAdmin || supabase;

function normalizeDigits(value) {
    return String(value || '').replace(/\D/g, '');
}

/**
 * 19 oct 2026: owner_admin_phone pasa a aceptar varios números reales,
 * separados por coma (ej. "5491122334455, 5491199887766") -- el dueño
 * pidió poder sumar otro contacto además del suyo, sin agregar columna
 * ni migración nueva, reusando el mismo campo TEXT ya existente.
 */
function parseOwnerPhones(raw) {
    return String(raw || '')
        .split(',')
        .map(p => normalizeDigits(p))
        .filter(Boolean);
}

/**
 * ¿El remoteJid que escribe coincide con ALGUNO de los números de admin
 * cargados por el tenant? Comparación exacta de dígitos -- sin fuzzy match.
 */
async function isOwnerAdminMessage(tenantId, remoteJid) {
    if (!tenantId || !remoteJid) return false;

    const { data: settings, error } = await db()
        .from('business_settings')
        .select('owner_admin_phone')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    if (error || !settings?.owner_admin_phone) return false;

    const ownerDigitsList = parseOwnerPhones(settings.owner_admin_phone);
    if (ownerDigitsList.length === 0) return false;

    const jidDigits = normalizeDigits(String(remoteJid).split('@')[0]);
    return jidDigits.length > 0 && ownerDigitsList.includes(jidDigits);
}

// Mismo criterio que isBaileysDisconnected() de followUpAgentService.js
// (no se importa desde acá para no acoplar este módulo chico a ese
// archivo grande -- es una función de una línea, duplicarla es más
// barato que el acoplamiento).
function isBaileysDisconnected(status) {
    return status === 'disconnected' || (typeof status === 'string' && status.startsWith('fatal_error'));
}

/**
 * Agregados reales del negocio -- misma clase de datos que
 * checkDailySummary() (followUpAgentService.js) arma para el email/
 * WhatsApp del resumen diario, pero consultados acá de forma
 * independiente y sin ningún efecto secundario (no manda email, no crea
 * notificación, no actualiza last_followup_summary_at) -- esto es una
 * consulta a demanda del propio dueño, no un ciclo del cron.
 */
async function getOwnerSummaryData(tenantId) {
    const [{ count: coldCount }, { count: hotCount }, { count: apptCount }, { data: baileysSessions }] = await Promise.all([
        db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('temperature', 'COLD'),
        db().from('leads').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('temperature', 'HOT'),
        db().from('appointments').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).in('status', ['pending', 'no-show']),
        db().from('whatsapp_sessions').select('instance_id, status, company_name').eq('tenant_id', tenantId).eq('provider', 'baileys')
    ]);

    const disconnectedBots = (baileysSessions || []).filter(b => isBaileysDisconnected(b.status));

    return {
        hotCount: hotCount || 0,
        coldCount: coldCount || 0,
        apptCount: apptCount || 0,
        totalBots: (baileysSessions || []).length,
        disconnectedBots
    };
}

function formatSummaryText({ hotCount, coldCount, apptCount, totalBots, disconnectedBots }) {
    const botLine = disconnectedBots.length > 0
        ? `⚠️ ${disconnectedBots.length} de tus bot${disconnectedBots.length > 1 ? 's' : ''} de WhatsApp está${disconnectedBots.length > 1 ? 'n' : ''} desconectado${disconnectedBots.length > 1 ? 's' : ''} -- entrá al panel y reconectalo.\n\n`
        : totalBots > 0 ? '✅ Todos tus bots de WhatsApp están conectados.\n\n' : '';
    return `${botLine}📊 Tenés ${hotCount} leads calientes, ${coldCount} leads fríos, y ${apptCount} turnos pendientes/no-show.`;
}

/**
 * Keywords determinísticas -- sin IA, respuesta inmediata. Devuelve el
 * texto de respuesta si matchea, o null si el mensaje no matchea
 * ninguna keyword (y debería pasar al fallback de IA).
 */
async function tryKeywordResponse(text, tenantId) {
    const normalized = String(text || '').toLowerCase().trim();

    if (/\bresumen\b/.test(normalized)) {
        const data = await getOwnerSummaryData(tenantId);
        return formatSummaryText(data);
    }

    if (/leads? (calientes?|frios?|fr[ií]os?)/.test(normalized)) {
        const data = await getOwnerSummaryData(tenantId);
        return `🔥 Leads calientes: ${data.hotCount}\n❄️ Leads fríos: ${data.coldCount}`;
    }

    if (/(esta|est[aá])\s+conectado|conexion|desconectad/.test(normalized)) {
        const data = await getOwnerSummaryData(tenantId);
        if (data.totalBots === 0) return 'No encontré ningún bot de WhatsApp (Baileys) conectado en tu cuenta.';
        if (data.disconnectedBots.length === 0) return `✅ Tu${data.totalBots > 1 ? 's' : ''} ${data.totalBots} bot${data.totalBots > 1 ? 's' : ''} de WhatsApp está${data.totalBots > 1 ? 'n' : ''} conectado${data.totalBots > 1 ? 's' : ''}.`;
        return `⚠️ ${data.disconnectedBots.map(b => b.company_name || b.instance_id).join(', ')} está${data.disconnectedBots.length > 1 ? 'n' : ''} desconectado${data.disconnectedBots.length > 1 ? 's' : ''} -- reconectalo desde el panel.`;
    }

    return null;
}

/**
 * Fallback de IA para cualquier otra pregunta -- sin function calling en
 * v1 (mismo criterio de simplicidad ya aplicado en otras partes del
 * proyecto), solo Q&A de solo lectura con los datos reales del negocio
 * como contexto. Nunca inventa números.
 */
async function answerWithAI(text, tenantId, companyName) {
    const data = await getOwnerSummaryData(tenantId);
    const systemMsg = `Sos el asistente INTERNO de "${companyName || 'este negocio'}" para SU DUEÑO -- no para sus clientes. Respondé de forma breve y directa (2-4 líneas, sin formato markdown, es un mensaje de WhatsApp), usando SOLO estos datos reales, sin inventar ningún número que no esté acá:
- Leads calientes: ${data.hotCount}
- Leads fríos: ${data.coldCount}
- Turnos pendientes/no-show: ${data.apptCount}
- Bots de WhatsApp conectados: ${data.totalBots - data.disconnectedBots.length}/${data.totalBots}
Si la pregunta no se puede responder con estos datos, decilo con honestidad en vez de inventar.`;

    const result = await callSequentialFallback(FALLBACK_CHAINS.CLAUDE_THEN_OPENAI_THEN_DEEPSEEK, systemMsg, text, { thinkingDisabled: true, maxTokens: 300 });
    if (!result) return 'No pude procesar tu consulta en este momento -- probá de nuevo en unos minutos.';
    return result.text;
}

async function handleOwnerAdminMessage(sock, remoteJid, text, instanceId, tenantId, config) {
    let reply;
    try {
        reply = await tryKeywordResponse(text, tenantId);
        if (!reply) reply = await answerWithAI(text, tenantId, config?.companyName);
    } catch (err) {
        console.error(`⚠️ [OwnerAssistant] Error respondiendo al dueño (tenant ${String(tenantId).substring(0, 8)}...):`, err.message);
        reply = 'Tuve un problema procesando tu consulta -- probá de nuevo en unos minutos.';
    }

    try {
        await sock.sendMessage(remoteJid, { text: reply });
    } catch (err) {
        console.error(`⚠️ [OwnerAssistant] Error enviando respuesta al dueño:`, err.message);
    }
}

module.exports = { isOwnerAdminMessage, handleOwnerAdminMessage, getOwnerSummaryData };

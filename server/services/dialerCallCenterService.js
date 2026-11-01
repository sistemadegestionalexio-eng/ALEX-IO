/**
 * server/services/dialerCallCenterService.js
 *
 * Call center humano parametrizable por tenant (ring group real, ver
 * sql/75_DIALER_CALL_CENTER_AGENTS.sql) -- reemplaza el número único de
 * transferencia (business_settings.dialer_transfer_phone_number,
 * confirmado vacío y sin uso real en ninguna llamada de esta sesión, 1
 * nov 2026) por una lista real de agentes humanos con orden de timbrado
 * y horario de atención.
 *
 * ⚠️ Alcance real de esta primera versión: elige el PRIMER agente activo
 * dentro de horario -- todavía NO reintenta con el siguiente agente si el
 * primero no atiende (eso requiere monitorear el resultado real del leg
 * transferido contra Telnyx, no confirmado todavía -- mismo criterio de
 * honestidad ya aplicado a handleTransferRequest() en
 * dialerConversationRelayService.js). Documentado para no prometer un
 * "ring group" completo que no está probado.
 */
const { supabase, supabaseAdmin } = require('./supabaseClient');

const db = () => supabaseAdmin || supabase;

async function getCallCenterHours(tenantId) {
    const { data } = await db()
        .from('business_settings')
        .select('timezone, dialer_call_center_hours_start, dialer_call_center_hours_end')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    return {
        timezone: data?.timezone || 'America/Mexico_City',
        start: data?.dialer_call_center_hours_start || null,
        end: data?.dialer_call_center_hours_end || null
    };
}

function isWithinHours(start, end, timezone) {
    if (!start || !end) return true; // sin horario configurado -- siempre disponible

    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(now);
    const hh = Number(parts.find(p => p.type === 'hour').value);
    const mm = Number(parts.find(p => p.type === 'minute').value);
    const currentMinutes = hh * 60 + mm;

    const [startH, startM] = start.split(':').map(Number);
    const [endH, endM] = end.split(':').map(Number);
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    if (startMinutes <= endMinutes) {
        return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
    }
    // Rango que cruza medianoche (ej. 22:00-06:00).
    return currentMinutes >= startMinutes || currentMinutes <= endMinutes;
}

/**
 * Devuelve el primer agente humano activo del tenant, ordenado por
 * ring_order, si el call center está dentro de horario -- o `null` si no
 * hay ninguno disponible (sin agentes activos, o fuera de horario).
 */
async function pickAvailableHumanAgent(tenantId) {
    const hours = await getCallCenterHours(tenantId);
    if (!isWithinHours(hours.start, hours.end, hours.timezone)) return null;

    const { data } = await db()
        .from('dialer_human_agents')
        .select('id, name, phone_number')
        .eq('tenant_id', tenantId)
        .eq('active', true)
        .order('ring_order', { ascending: true })
        .limit(1)
        .maybeSingle();

    return data || null;
}

module.exports = { pickAvailableHumanAgent, getCallCenterHours, isWithinHours };

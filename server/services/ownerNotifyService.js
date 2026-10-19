/**
 * server/services/ownerNotifyService.js
 *
 * Wrapper sobre sendOwnerAlertEmail() (emailChannel.js) que además intenta
 * mandar la misma alerta por WhatsApp a uno o más números del tenant, si
 * cargó alguno (business_settings.owner_admin_phone, ver
 * sql/51_OWNER_ADMIN_PHONE.sql y el plan "Asistente de WhatsApp para el
 * dueño de cada tenant"). Acepta varios números reales separados por coma.
 *
 * Restringido a Baileys en v1 -- es texto libre sin restricción de
 * ventana/template, a diferencia de 360dialog/Meta Cloud (ver
 * sendFollowUp() en followUpAgentService.js para ese caso). Sin sesión
 * Baileys activa, o sin número cargado, el email sigue mandándose igual
 * -- este wrapper nunca degrada el comportamiento actual, solo lo suma.
 */
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { sendOwnerAlertEmail } = require('./emailChannel');
const { getAdapterByInstanceId } = require('./adapterFactory');

const db = () => supabaseAdmin || supabase;

// 19 oct 2026: owner_admin_phone acepta varios números reales, separados
// por coma (ej. "5491122334455, 5491199887766") -- el dueño pidió poder
// sumar otro contacto de aviso, sin columna/migración nueva, reusando el
// mismo campo TEXT ya existente (mismo criterio que
// services/whatsapp/ownerAssistantService.js, que valida el lado inverso).
function parseOwnerPhones(raw) {
    return String(raw || '')
        .split(',')
        .map(p => p.trim())
        .filter(Boolean);
}

async function sendOwnerWhatsApp(tenantId, text) {
    if (!tenantId || !text) return { sent: false, reason: 'missing_tenant_or_text' };

    const { data: settings } = await db()
        .from('business_settings')
        .select('owner_admin_phone')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    const phones = parseOwnerPhones(settings?.owner_admin_phone);
    if (phones.length === 0) return { sent: false, reason: 'no_owner_admin_phone' };

    const { data: sessions } = await db()
        .from('whatsapp_sessions')
        .select('instance_id')
        .eq('tenant_id', tenantId)
        .eq('provider', 'baileys')
        .in('status', ['online', 'connecting'])
        .limit(1);

    const instanceId = sessions?.[0]?.instance_id;
    if (!instanceId) return { sent: false, reason: 'no_active_baileys_session' };

    const adapter = await getAdapterByInstanceId(instanceId);
    if (!adapter) return { sent: false, reason: 'no_adapter' };

    const results = await Promise.allSettled(phones.map(phone => adapter.sendMessage(phone, text)));
    const sentCount = results.filter(r => r.status === 'fulfilled').length;
    if (sentCount === 0) {
        const firstError = results.find(r => r.status === 'rejected');
        return { sent: false, reason: firstError?.reason?.message || 'all_sends_failed' };
    }
    return { sent: true, sentCount, totalPhones: phones.length };
}

/**
 * Mismo shape de parámetros que sendOwnerAlertEmail() -- los call sites
 * existentes solo cambian el nombre de la función que llaman, sin tocar
 * el resto. `text` (plano, sin HTML) es lo que se manda por WhatsApp si
 * corresponde; el email sigue mandándose siempre, sin cambios.
 */
async function notifyOwner({ to, subject, html, text, tenantId }) {
    const emailResult = await sendOwnerAlertEmail({ to, subject, html, text, tenantId });

    if (tenantId) {
        sendOwnerWhatsApp(tenantId, text).catch(e =>
            console.warn(`[OwnerNotify] Falló el envío por WhatsApp al dueño (tenant ${String(tenantId).substring(0, 8)}...):`, e.message)
        );
    }

    return emailResult;
}

module.exports = { notifyOwner, sendOwnerWhatsApp };

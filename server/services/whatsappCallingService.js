/**
 * server/services/whatsappCallingService.js
 *
 * Llamadas de voz reales por WhatsApp Business Calling -- upsell nuevo,
 * separado del agente de seguimiento por mensajes (CLAUDE.md sección 22).
 * Arquitectura de 2 partes, verificada contra documentación real antes de
 * escribir esto:
 *   1. El PERMISO de llamada y la señal de "conectar" pasan por la API
 *      oficial de WhatsApp (360dialog/Meta Cloud) -- un Message Template
 *      con un componente CALL_PERMISSION_REQUEST (confirmado contra
 *      docs.360dialog.com).
 *   2. La señalización de AUDIO real (SDP/WebRTC: ICE, DTLS-SRTP, OPUS)
 *      la maneja Telnyx -- confirmado que Telnyx tiene soporte nativo de
 *      WhatsApp Business Calling sobre el mismo número que ya se usa
 *      para SMS (telnyxAdapter.js), sin necesidad de correr un media
 *      server propio. Se marca con `to: "<telefono>@whatsapp-<numero_telnyx>.sip.telnyx.com"`
 *      en la Call Control API de Telnyx (POST /v2/calls).
 *
 * ⚠️ HONESTO SOBRE LO NO VERIFICADO: el payload exacto del webhook de
 * 360dialog/Meta cuando el usuario responde al pedido de permiso
 * (otorgado/denegado) no se pudo confirmar contra documentación real
 * (los fetches a esas páginas específicas de 360dialog devolvieron 404 o
 * contenido genérico). Se modeló siguiendo el mismo patrón que el resto
 * de los webhooks de WhatsApp Cloud API que SÍ están confirmados en este
 * repo (un array `calls` análogo al array `messages` que ya maneja
 * `webhooks-multi.js`) -- **hay que confirmar esta forma contra un
 * webhook real antes de depender de esto en producción.**
 *
 * Requiere (configuración manual, no por API):
 *   - `business_settings.whatsapp_call_permission_template_name`: nombre
 *     del template aprobado con el componente CALL_PERMISSION_REQUEST.
 *   - `business_settings.telnyx_whatsapp_calling_connection_id`: el
 *     Connection ID que Telnyx genera solo al activar "WhatsApp Calling"
 *     sobre el número del tenant en Mission Control.
 *   - `bots.telnyx_phone_number`: ya existe, es el mismo número que usa
 *     `telnyxAdapter.js` para SMS.
 */

const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { getAdapterByInstanceId } = require('./adapterFactory');

const db = () => supabaseAdmin || supabase;
const TELNYX_API_KEY = (process.env.TELNYX_API_KEY || '').trim();
const TELNYX_BASE_URL = 'https://api.telnyx.com/v2';

const CALL_PERMISSION_REQUEST_COOLDOWN_HOURS = 24; // regla de Meta: máximo 1 pedido cada 24hs
const CALL_PERMISSION_GRANT_WINDOW_HOURS = 72;      // regla de Meta: una vez otorgado, 72hs para llamar

/**
 * Manda el pedido de permiso de llamada -- un Message Template normal
 * con un componente CALL_PERMISSION_REQUEST. Reusa el adapter ya
 * cableado (360dialog o Meta Cloud), NO Baileys -- WhatsApp Calling solo
 * existe en la API oficial.
 */
async function sendCallPermissionRequest({ tenantId, leadId, instanceId, phone }) {
    const { data: settings } = await db()
        .from('business_settings')
        .select('whatsapp_call_permission_template_name, whatsapp_template_language')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    const templateName = settings?.whatsapp_call_permission_template_name;
    if (!templateName) {
        return { sent: false, reason: 'no_call_permission_template_configured' };
    }

    // Cooldown de 24hs por lead -- Meta rechaza un segundo pedido antes.
    const cooldownCutoff = new Date(Date.now() - CALL_PERMISSION_REQUEST_COOLDOWN_HOURS * 3600000).toISOString();
    const { data: recent } = await db()
        .from('whatsapp_call_permissions')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('phone', phone)
        .gte('requested_at', cooldownCutoff)
        .limit(1)
        .maybeSingle();
    if (recent) return { sent: false, reason: 'cooldown_active' };

    const adapter = await getAdapterByInstanceId(instanceId);
    if (!adapter) return { sent: false, reason: 'no_adapter' };
    if (typeof adapter.sendTemplateMessage !== 'function' && typeof adapter.sendTemplate !== 'function') {
        return { sent: false, reason: 'adapter_has_no_template_method' };
    }

    try {
        if (typeof adapter.sendTemplateMessage === 'function') {
            await adapter.sendTemplateMessage(phone, templateName, [], settings?.whatsapp_template_language || 'es');
        } else {
            await adapter.sendTemplate(phone, templateName, settings?.whatsapp_template_language || 'es');
        }
    } catch (err) {
        return { sent: false, reason: err.message };
    }

    const { data: inserted, error } = await db()
        .from('whatsapp_call_permissions')
        .insert({ tenant_id: tenantId, lead_id: leadId || null, instance_id: instanceId, phone, status: 'requested' })
        .select('id')
        .single();

    if (error) return { sent: true, tracked: false, reason: error.message };
    return { sent: true, tracked: true, permissionId: inserted.id };
}

/**
 * Se llama desde el webhook cuando Meta/360dialog notifica la respuesta
 * del usuario al pedido de permiso. `granted` viene de la interpretación
 * del webhook -- ver la advertencia de forma-no-confirmada al inicio del
 * archivo.
 */
async function handleCallPermissionResponse({ tenantId, phone, granted }) {
    const { data: pending } = await db()
        .from('whatsapp_call_permissions')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('phone', phone)
        .eq('status', 'requested')
        .order('requested_at', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (!pending) {
        console.warn(`[WhatsAppCalling] Respuesta de permiso recibida para ${phone} pero no hay pedido pendiente -- ignorando.`);
        return { updated: false };
    }

    const update = {
        status: granted ? 'granted' : 'denied',
        responded_at: new Date().toISOString()
    };
    if (granted) {
        update.grant_expires_at = new Date(Date.now() + CALL_PERMISSION_GRANT_WINDOW_HOURS * 3600000).toISOString();
    }

    await db().from('whatsapp_call_permissions').update(update).eq('id', pending.id);
    return { updated: true, permissionId: pending.id };
}

/**
 * Inicia la llamada real vía Telnyx, una vez que hay permiso vigente.
 * Requiere que el tenant ya haya activado "WhatsApp Calling" sobre su
 * número en el dashboard de Telnyx (paso manual, no automatizable).
 */
async function initiateCall({ tenantId, leadId, phone, instanceId }) {
    if (!TELNYX_API_KEY) return { initiated: false, reason: 'telnyx_api_key_not_configured' };

    const { data: permission } = await db()
        .from('whatsapp_call_permissions')
        .select('id, grant_expires_at')
        .eq('tenant_id', tenantId)
        .eq('phone', phone)
        .eq('status', 'granted')
        .order('responded_at', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (!permission) return { initiated: false, reason: 'no_granted_permission' };
    if (new Date(permission.grant_expires_at) < new Date()) {
        return { initiated: false, reason: 'permission_expired' };
    }

    const { data: settings } = await db()
        .from('business_settings')
        .select('telnyx_whatsapp_calling_connection_id')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const connectionId = settings?.telnyx_whatsapp_calling_connection_id;
    if (!connectionId) return { initiated: false, reason: 'no_telnyx_connection_configured' };

    const { data: bot } = await db()
        .from('bots')
        .select('telnyx_phone_number')
        .eq('id', instanceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const telnyxNumber = bot?.telnyx_phone_number;
    if (!telnyxNumber) return { initiated: false, reason: 'no_telnyx_number_for_instance' };

    const cleanPhone = String(phone).replace(/\D/g, '');
    const dialTo = `${cleanPhone}@whatsapp-${telnyxNumber}.sip.telnyx.com`;
    const webhookUrl = `${process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com'}/api/telnyx/call-webhook`;

    try {
        const response = await axios.post(`${TELNYX_BASE_URL}/calls`, {
            connection_id: connectionId,
            to: dialTo,
            from: telnyxNumber,
            webhook_url: webhookUrl
        }, {
            headers: {
                Authorization: `Bearer ${TELNYX_API_KEY}`,
                'Content-Type': 'application/json'
            },
            timeout: 15000
        });

        const callControlId = response.data?.data?.call_control_id || response.data?.data?.call_leg_id || null;

        const { data: inserted, error: insertError } = await db()
            .from('whatsapp_calls')
            .insert({
                tenant_id: tenantId,
                lead_id: leadId || null,
                permission_id: permission.id,
                telnyx_call_control_id: callControlId,
                status: 'initiated'
            })
            .select('id')
            .single();

        // 10 dic 2026 (A18): antes esto no chequeaba `error` -- la llamada
        // real a Telnyx ya salió, pero si este insert fallaba quedaba sin
        // registro, y handleTelnyxCallEvent() nunca la encuentra por
        // telnyx_call_control_id, así que answered/hangup/duration se
        // pierden en silencio para una llamada que sí ocurrió de verdad.
        if (insertError) {
            console.error(`🚨 [Calling] Llamada ${callControlId} salió por Telnyx pero no se pudo registrar en whatsapp_calls: ${insertError.message}`);
        }

        return { initiated: true, callId: inserted?.id, telnyxCallControlId: callControlId, trackingFailed: !!insertError };
    } catch (err) {
        const errMsg = err.response?.data?.errors?.[0]?.detail || err.message;
        return { initiated: false, reason: errMsg };
    }
}

/**
 * Actualiza el registro de la llamada a partir de un webhook real de
 * Telnyx (call.initiated / call.answered / call.hangup). Estos 3 eventos
 * y sus nombres SÍ están confirmados contra documentación/resultados de
 * búsqueda reales de Telnyx -- a diferencia del webhook de permiso de
 * arriba.
 */
async function handleTelnyxCallEvent(eventType, payload) {
    const callControlId = payload?.call_control_id;
    if (!callControlId) return { updated: false, reason: 'missing_call_control_id' };

    const { data: call } = await db()
        .from('whatsapp_calls')
        .select('id, initiated_at')
        .eq('telnyx_call_control_id', callControlId)
        .maybeSingle();
    if (!call) return { updated: false, reason: 'call_not_found' };

    const update = {};
    if (eventType === 'call.initiated') {
        update.status = 'ringing';
    } else if (eventType === 'call.answered') {
        update.status = 'answered';
        update.answered_at = new Date().toISOString();
    } else if (eventType === 'call.hangup') {
        update.status = payload?.hangup_cause === 'normal_clearing' ? 'completed' : (payload?.hangup_cause || 'failed');
        update.ended_at = new Date().toISOString();
        update.hangup_cause = payload?.hangup_cause || null;
        if (call.initiated_at) {
            update.duration_seconds = Math.max(0, Math.round((Date.now() - new Date(call.initiated_at).getTime()) / 1000));
        }
    } else {
        return { updated: false, reason: 'unhandled_event_type' };
    }

    await db().from('whatsapp_calls').update(update).eq('id', call.id);
    return { updated: true };
}

module.exports = {
    sendCallPermissionRequest,
    handleCallPermissionResponse,
    initiateCall,
    handleTelnyxCallEvent
};

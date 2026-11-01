/**
 * server/services/outboundDialerService.js
 *
 * Fase A del dialer saliente de IA (ver plan "Dialer saliente de IA" en
 * elegant-pondering-babbage.md). Origina llamadas telefónicas REALES
 * (Telnyx Voice API estándar, no WhatsApp Business Calling) reusando el
 * número + conexión TeXML que el tenant ya tiene provisionados para el
 * Agente de Voz entrante (whatsapp_sessions, provider='telnyx_voice') --
 * no se construye una provisión de número separada para el dialer, es la
 * misma línea.
 *
 * ⚠️ HONESTO SOBRE LO NO VERIFICADO: el endpoint exacto de Telnyx para
 * originar una llamada saliente vía TeXML (`POST /v2/texml/calls/{connection_id}`
 * con `To`/`From`/`Url`) no se confirmó en esta sesión contra la
 * documentación real ni contra una llamada de prueba -- se modeló siguiendo
 * el mismo patrón (TeXML compatible con TwiML) ya usado y confirmado para
 * el webhook de llamadas ENTRANTES (routes/telnyxVoiceRelay.js). Confirmar
 * contra Telnyx real antes de depender de esto en producción, mismo
 * criterio de honestidad ya aplicado al resto del proyecto de voz.
 */
const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { TELNYX_API_BASE, authHeaders, getPublicBaseUrl } = require('./telnyxProvisioningCore');
const { ensureTexmlConnection } = require('./telnyxVoiceProvisioning');

const db = () => supabaseAdmin || supabase;

/**
 * Busca el número de Telnyx Voice ya provisionado y activo del tenant
 * (mismo que usa el Agente de Voz entrante) -- el dialer no provisiona
 * un número propio, reusa esa misma línea.
 */
async function getTenantVoiceNumber(tenantId) {
    const { data, error } = await db()
        .from('whatsapp_sessions')
        .select('external_mapping_key, status')
        .eq('tenant_id', tenantId)
        .eq('provider', 'telnyx_voice')
        .eq('status', 'active')
        .maybeSingle();

    if (error || !data?.external_mapping_key) return null;
    return data.external_mapping_key;
}

function buildAnswerWebhookUrl({ tenantId, campaignId, scriptType, leadId, collectionsAccountId, record }) {
    const base = getPublicBaseUrl().replace(/\/+$/, '');
    const query = new URLSearchParams({
        tenantId,
        scriptType,
        campaignId: campaignId || '',
        leadId: leadId || '',
        collectionsAccountId: collectionsAccountId || '',
        // 1 nov 2026: SOLO se activa cuando el caller pasa `record: true`
        // explícitamente -- caso puntual de Gabriel (dueño de la cuenta Y
        // del número de destino) dando consentimiento real para probar la
        // grabación sobre su propio teléfono. No usar para llamadas a
        // terceros sin su consentimiento real.
        record: record ? '1' : ''
    });
    return `${base}/api/telnyx/dialer/answered?${query.toString()}`;
}

/**
 * Origina la llamada real. `scriptType` es 'sales' | 'collections'.
 * `leadId`/`collectionsAccountId` son opcionales, uno u otro según el
 * caso de uso -- se usan para linkear dialer_call_log al registro real.
 * `record` (opcional, default false) inicia grabación real vía Telnyx
 * Call Control API -- solo usar con consentimiento real del destinatario.
 */
async function initiateOutboundCall({ tenantId, toPhone, campaignId, scriptType, leadId, collectionsAccountId, record }) {
    if (!tenantId || !toPhone || !scriptType) {
        return { initiated: false, reason: 'missing_required_params' };
    }
    if (!['sales', 'collections'].includes(scriptType)) {
        return { initiated: false, reason: 'invalid_script_type' };
    }

    const fromNumber = await getTenantVoiceNumber(tenantId);
    if (!fromNumber) {
        return { initiated: false, reason: 'no_active_voice_number' };
    }

    // El tenant define su propio guion -- nunca se fabrica un guion
    // genérico de cobranza/venta sin que el dueño lo haya revisado (mismo
    // criterio ya aplicado a los templates de WhatsApp en sendFollowUp()).
    const promptColumn = scriptType === 'collections' ? 'dialer_collections_prompt' : 'dialer_sales_prompt';
    const { data: settings } = await db()
        .from('business_settings')
        .select(promptColumn)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    if (!settings?.[promptColumn]) {
        return { initiated: false, reason: 'no_script_configured' };
    }

    let connectionId;
    try {
        connectionId = await ensureTexmlConnection();
    } catch (err) {
        return { initiated: false, reason: `connection_error: ${err.message}` };
    }

    const answerUrl = buildAnswerWebhookUrl({ tenantId, campaignId, scriptType, leadId, collectionsAccountId, record });

    let callControlId = null;
    try {
        const response = await axios.post(`${TELNYX_API_BASE}/texml/calls/${connectionId}`, {
            To: toPhone,
            From: fromNumber,
            Url: answerUrl
        }, { headers: authHeaders(), timeout: 15000 });
        // 1 nov 2026: la llamada real a Lenis demostró el bug -- la
        // respuesta REAL de Telnyx a POST /texml/calls/{connection_id} trae
        // `call_sid` (confirmado con una llamada real, ver CLAUDE.md), no
        // `call_control_id` ni `sid`. Antes esto siempre guardaba `null`,
        // así que dialerConversationRelayService.js nunca podía encontrar
        // la fila por `call_control_id` cuando llegaba el frame `setup` --
        // la llamada se atendía y se hablaba con la IA de verdad, pero el
        // status en `dialer_call_log` se quedaba en 'initiated' para
        // siempre. El valor que se guarda en la columna `call_control_id`
        // es por ahora el `call_sid` (es el único ID que tenemos al
        // originar) -- dialerConversationRelayService.js lo actualiza al
        // call_control_id real una vez que llega el frame `setup`.
        callControlId = response.data?.call_sid || response.data?.call_control_id || null;
    } catch (err) {
        const detail = err.response?.data?.errors?.[0]?.detail || err.message;
        await logCallAttempt({ tenantId, campaignId, scriptType, toPhone, leadId, collectionsAccountId, status: 'failed', callControlId: null });
        return { initiated: false, reason: `telnyx_error: ${detail}` };
    }

    await logCallAttempt({ tenantId, campaignId, scriptType, toPhone, leadId, collectionsAccountId, status: 'initiated', callControlId });
    return { initiated: true, callControlId };
}

async function logCallAttempt({ tenantId, campaignId, scriptType, toPhone, leadId, collectionsAccountId, status, callControlId }) {
    try {
        const { error } = await db().from('dialer_call_log').insert({
            tenant_id: tenantId,
            campaign_id: campaignId || null,
            script_type: scriptType,
            phone: toPhone,
            lead_id: leadId || null,
            collections_account_id: collectionsAccountId || null,
            call_control_id: callControlId,
            status
        });
        if (error) console.warn('[OutboundDialer] No se pudo loguear el intento de llamada:', error.message);
    } catch (err) {
        console.warn('[OutboundDialer] Error logueando intento de llamada:', err.message);
    }
}

module.exports = { initiateOutboundCall, getTenantVoiceNumber, buildAnswerWebhookUrl };

// telnyxVoiceProvisioning.js -- Fase 2 ("Multi-tenant y activación") del
// plan de voz en tiempo real (informe "ALEX IO Voz en Vivo", CLAUDE.md
// sección 108). Aprovisiona un número real de Telnyx con capacidad de voz
// para un tenant, mismo patrón de negocio ya decidido para SMS (CLAUDE.md
// sección 5: ALEX IO compra el número vía API automáticamente cuando el
// cliente activa el canal).
//
// 3 llamadas reales a la API de Telnyx, en orden:
//   1. Buscar un número disponible con capacidad de voz (Number Search).
//   2. Ordenarlo -- esto SÍ tiene costo real (Number Orders).
//   3. Asignarle la TeXML Application que ya apunta a nuestro webhook de
//      /incoming (la misma Fase 0 ya construida), para que Telnyx llame a
//      ese webhook en cada llamada entrante a ese número.
//
// La TeXML Application es una única conexión compartida por TODOS los
// tenants (nuestro webhook /incoming ya resuelve el tenant real por el
// número "To" -- no hace falta una app por tenant). Se cachea en memoria
// del proceso para no recrearla en cada activación; persistirla entre
// reinicios es tan simple como cargar TELNYX_VOICE_TEXML_CONNECTION_ID en
// Render una vez creada.
//
// 21 agosto 2026: getApiKey/authHeaders/getPublicBaseUrl/searchAvailableNumber/
// orderNumber se extrajeron a telnyxProvisioningCore.js al construir el
// mismo flujo para SMS/WhatsApp (telnyxSmsProvisioning.js) -- evita
// duplicar código que ya causó un bug real una vez en este proyecto
// (getInstanceConfig(), ver campaignQueueService.js).
const axios = require('axios');
const { CONVERSATION_RELAY_WS_PATH } = require('./telnyxConversationRelayService');
const { TELNYX_API_BASE, authHeaders, getPublicBaseUrl, searchAvailableNumber, orderNumber } = require('./telnyxProvisioningCore');

const TEXML_APP_FRIENDLY_NAME = 'ALEX IO Voice Agent';

/**
 * Busca la TeXML Application compartida ya creada (por friendly_name), o
 * la crea si es la primera activación de todo el proyecto. Cacheada en
 * memoria del proceso -- ver comentario de cabecera sobre persistirla vía
 * TELNYX_VOICE_TEXML_CONNECTION_ID.
 * @returns {Promise<string>} connection_id
 */
async function ensureTexmlConnection() {
    const envOverride = (process.env.TELNYX_VOICE_TEXML_CONNECTION_ID || '').trim();
    if (envOverride) return envOverride;

    if (global.__telnyxVoiceTexmlConnectionId) {
        return global.__telnyxVoiceTexmlConnectionId;
    }

    const voiceUrl = `${getPublicBaseUrl()}/api/telnyx/voice-relay/incoming`;

    // Reusar si ya existe (ej. otro tenant activó primero en este mismo
    // proceso, o el proceso se reinició y perdió el cache en memoria).
    const list = await axios.get(`${TELNYX_API_BASE}/texml_applications`, {
        headers: authHeaders(),
        params: { 'filter[friendly_name]': TEXML_APP_FRIENDLY_NAME },
        timeout: 10000
    });
    // 17 nov 2026 (A1): el filtro de Telnyx no garantiza match exacto --
    // tomar [0] a ciegas puede devolver otra TeXML Application si el
    // filtro hace match parcial o hay más de una con nombre similar.
    const existing = (list.data?.data || []).find(app => app.friendly_name === TEXML_APP_FRIENDLY_NAME);
    if (existing?.id) {
        global.__telnyxVoiceTexmlConnectionId = existing.id;
        return existing.id;
    }

    const created = await axios.post(`${TELNYX_API_BASE}/texml_applications`, {
        friendly_name: TEXML_APP_FRIENDLY_NAME,
        voice_url: voiceUrl,
        voice_method: 'POST',
        active: true
    }, { headers: authHeaders(), timeout: 10000 });

    const connectionId = created.data?.data?.id;
    if (!connectionId) {
        throw new Error('Telnyx no devolvió un id al crear la TeXML Application');
    }
    console.warn(`[TelnyxVoiceProvisioning] TeXML Application creada (${connectionId}) -- fijar TELNYX_VOICE_TEXML_CONNECTION_ID en Render para no recrearla en cada reinicio del proceso.`);
    global.__telnyxVoiceTexmlConnectionId = connectionId;
    return connectionId;
}

/**
 * Asigna la TeXML Application (connection_id) al número recién comprado --
 * sin esto, Telnyx no sabe a qué webhook llamar cuando entra una llamada
 * real a ese número.
 */
async function assignConnectionToNumber(phoneNumberId, connectionId) {
    await axios.patch(`${TELNYX_API_BASE}/phone_numbers/${phoneNumberId}`, {
        connection_id: connectionId
    }, { headers: authHeaders(), timeout: 10000 });
}

/**
 * Orquesta las 3 llamadas reales de punta a punta para un tenant nuevo.
 * @returns {Promise<{phoneNumber: string, phoneNumberId: string, connectionId: string}>}
 */
async function provisionVoiceNumberForTenant({ countryCode = 'US' } = {}) {
    const connectionId = await ensureTexmlConnection();
    const availableNumber = await searchAvailableNumber(countryCode, 'voice');
    const { phoneNumberId, phoneNumber } = await orderNumber(availableNumber);
    await assignConnectionToNumber(phoneNumberId, connectionId);
    return { phoneNumber, phoneNumberId, connectionId };
}

module.exports = {
    searchAvailableNumber,
    orderNumber,
    ensureTexmlConnection,
    assignConnectionToNumber,
    provisionVoiceNumberForTenant
};

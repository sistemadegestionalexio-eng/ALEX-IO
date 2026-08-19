// telnyxVoiceProvisioning.js -- Fase 2 ("Multi-tenant y activación") del
// plan de voz en tiempo real (informe "ALEX IO Voz en Vivo", CLAUDE.md
// sección 108). Aprovisiona un número real de Telnyx con capacidad de voz
// para un tenant, mismo patrón de negocio ya decidido para SMS (CLAUDE.md
// sección 5: ALEX IO compra el número vía API automáticamente cuando el
// cliente activa el canal) -- nunca antes construido para ningún canal en
// este repo, así que esta es la primera implementación real, no una
// réplica de código existente.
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
// Render una vez creada (mismo criterio ya usado en otras partes de esta
// sesión para valores que se resuelven una vez y después se fijan por env
// var, ej. TELNYX_VOICE_RELAY_BASE_URL).
const axios = require('axios');
const { CONVERSATION_RELAY_WS_PATH } = require('./telnyxConversationRelayService');

const TELNYX_API_BASE = 'https://api.telnyx.com/v2';
const TEXML_APP_FRIENDLY_NAME = 'ALEX IO Voice Agent';

function getApiKey() {
    const key = (process.env.TELNYX_API_KEY || '').trim();
    if (!key) throw new Error('TELNYX_API_KEY no configurada');
    return key;
}

function authHeaders() {
    return { Authorization: `Bearer ${getApiKey()}`, 'Content-Type': 'application/json' };
}

// Mismo patrón de resolución de URL pública ya usado en
// routes/telnyxVoiceRelay.js (getRelayWsUrl) y en ghlOAuth.js/
// manychatOAuth.js -- prioridad explícita de env vars, sin adivinar nada
// nuevo acá.
function getPublicBaseUrl() {
    const explicit = process.env.TELNYX_VOICE_RELAY_BASE_URL
        || process.env.PUBLIC_API_URL
        || process.env.RENDER_EXTERNAL_URL;
    if (!explicit) {
        throw new Error('No se pudo determinar la URL pública del servidor (TELNYX_VOICE_RELAY_BASE_URL / PUBLIC_API_URL / RENDER_EXTERNAL_URL)');
    }
    return explicit.replace(/\/+$/, '');
}

/**
 * Busca un número real disponible con capacidad de voz en Telnyx.
 * @param {string} countryCode - ISO 2 letras, default 'US' (mismo default
 *   ya usado en el resto de la sección de Telnyx de este proyecto).
 * @returns {Promise<string>} el número en formato E.164, ej. "+15551234567"
 */
async function searchAvailableNumber(countryCode = 'US') {
    const res = await axios.get(`${TELNYX_API_BASE}/available_phone_numbers`, {
        headers: authHeaders(),
        params: {
            'filter[country_code]': countryCode,
            'filter[features][]': 'voice',
            'filter[limit]': 5
        },
        timeout: 10000
    });

    const candidates = res.data?.data || [];
    if (candidates.length === 0) {
        throw new Error(`Sin números disponibles con voz para el país ${countryCode}`);
    }
    return candidates[0].phone_number;
}

/**
 * Ordena (compra) un número real -- tiene costo real de cuenta de Telnyx.
 * @returns {Promise<{phoneNumberId: string, phoneNumber: string}>}
 */
async function orderNumber(phoneNumber) {
    const res = await axios.post(`${TELNYX_API_BASE}/number_orders`, {
        phone_numbers: [{ phone_number: phoneNumber }]
    }, { headers: authHeaders(), timeout: 15000 });

    const orderedNumber = res.data?.data?.phone_numbers?.[0];
    if (!orderedNumber?.id) {
        throw new Error('La orden de compra no devolvió el id del número comprado');
    }
    return { phoneNumberId: orderedNumber.id, phoneNumber: orderedNumber.phone_number || phoneNumber };
}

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
    const existing = (list.data?.data || [])[0];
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
    const availableNumber = await searchAvailableNumber(countryCode);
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

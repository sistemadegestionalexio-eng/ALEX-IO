// telnyxProvisioningCore.js -- piezas compartidas entre la compra real de
// números de Telnyx para Voz (telnyxVoiceProvisioning.js) y para SMS/
// WhatsApp (telnyxSmsProvisioning.js). Extraído el 21 agosto 2026 al
// construir el segundo caso -- copiar/pegar getApiKey/authHeaders/
// getPublicBaseUrl/orderNumber por segunda vez hubiera sido el mismo
// patrón de duplicación que ya causó un bug real en getInstanceConfig()
// (ver campaignQueueService.js/leadsAndBroadcast.js, sección de Campañas).
const axios = require('axios');

const TELNYX_API_BASE = 'https://api.telnyx.com/v2';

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
 * Busca un número real disponible en Telnyx con la capacidad pedida.
 * @param {string} countryCode - ISO 2 letras, default 'US'.
 * @param {string} feature - 'voice' | 'sms' (filter[features][] de Telnyx).
 * @returns {Promise<string>} el número en formato E.164, ej. "+15551234567"
 */
async function searchAvailableNumber(countryCode = 'US', feature = 'voice') {
    const res = await axios.get(`${TELNYX_API_BASE}/available_phone_numbers`, {
        headers: authHeaders(),
        params: {
            'filter[country_code]': countryCode,
            'filter[features][]': feature,
            'filter[limit]': 5
        },
        timeout: 10000
    });

    const candidates = res.data?.data || [];
    if (candidates.length === 0) {
        throw new Error(`Sin números disponibles con capacidad de ${feature} para el país ${countryCode}`);
    }
    return candidates[0].phone_number;
}

/**
 * Ordena (compra) un número real -- tiene costo real de cuenta de Telnyx.
 * Genérico: no depende de si el número es para voz o SMS/WhatsApp.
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

module.exports = {
    TELNYX_API_BASE,
    getApiKey,
    authHeaders,
    getPublicBaseUrl,
    searchAvailableNumber,
    orderNumber
};

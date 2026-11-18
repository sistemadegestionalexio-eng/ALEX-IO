// telnyxSmsProvisioning.js -- compra real de un número de Telnyx con
// capacidad de SMS/WhatsApp para un tenant (21 agosto 2026, mismo patrón
// de negocio ya decidido y ya construido para Voz -- ver
// telnyxVoiceProvisioning.js -- CLAUDE.md sección 5: "ALEX IO compra el
// número vía API automáticamente cuando el cliente activa el canal").
//
// La activación de 1 click original (routes/saas.js, POST
// /channels/telnyx/activate) nunca compraba nada real -- solo marcaba un
// flag en whatsapp_sessions con credenciales vacías, así que ningún tenant
// tenía en realidad un número propio para SMS/WhatsApp. Este archivo es la
// implementación real, reemplazando ese flag decorativo.
//
// 3 llamadas reales a la API de Telnyx, en orden:
//   1. Buscar un número disponible con capacidad de SMS (Number Search,
//      feature='sms' -- confirmado contra la documentación real de Telnyx
//      antes de escribir esto, no adivinado).
//   2. Ordenarlo -- costo real (Number Orders).
//   3. Asignarle un Messaging Profile con webhook_url apuntando a nuestro
//      webhook real (/api/telnyx/webhook, ya construido y con verificación
//      de firma corregida en la auditoría STRIDE de esta sesión) -- sin
//      esto, los mensajes entrantes a ese número nunca llegan a nuestro
//      backend. Confirmado: PATCH /v2/phone_numbers/{id} con
//      {messaging_profile_id}, mismo patrón exacto que Voz usa con
//      {connection_id}.
const axios = require('axios');
const { TELNYX_API_BASE, authHeaders, getPublicBaseUrl, searchAvailableNumber, orderNumber } = require('./telnyxProvisioningCore');

const MESSAGING_PROFILE_FRIENDLY_NAME = 'ALEX IO SMS/WhatsApp';

/**
 * Busca el Messaging Profile compartido ya creado (por nombre), o lo crea
 * si es la primera activación de todo el proyecto. Cacheado en memoria del
 * proceso, mismo criterio que ensureTexmlConnection() en
 * telnyxVoiceProvisioning.js -- persistirlo entre reinicios es tan simple
 * como fijar TELNYX_SMS_MESSAGING_PROFILE_ID en Render una vez creado.
 * @returns {Promise<string>} messaging_profile_id
 */
async function ensureMessagingProfile() {
    const envOverride = (process.env.TELNYX_SMS_MESSAGING_PROFILE_ID || '').trim();
    if (envOverride) return envOverride;

    if (global.__telnyxSmsMessagingProfileId) {
        return global.__telnyxSmsMessagingProfileId;
    }

    const webhookUrl = `${getPublicBaseUrl()}/api/telnyx/webhook`;

    // Reusar si ya existe (ej. otro tenant activó primero en este mismo
    // proceso, o el proceso se reinició y perdió el cache en memoria).
    const list = await axios.get(`${TELNYX_API_BASE}/messaging_profiles`, {
        headers: authHeaders(),
        params: { 'filter[name]': MESSAGING_PROFILE_FRIENDLY_NAME },
        timeout: 10000
    });
    // 17 nov 2026 (A2): mismo fix que A1 (telnyxVoiceProvisioning.js) -- el
    // filtro de Telnyx no garantiza match exacto, [0] puede devolver otro
    // Messaging Profile si hay más de uno con nombre similar.
    const existing = (list.data?.data || []).find(p => p.name === MESSAGING_PROFILE_FRIENDLY_NAME);
    if (existing?.id) {
        global.__telnyxSmsMessagingProfileId = existing.id;
        return existing.id;
    }

    const created = await axios.post(`${TELNYX_API_BASE}/messaging_profiles`, {
        name: MESSAGING_PROFILE_FRIENDLY_NAME,
        webhook_url: webhookUrl,
        enabled: true
    }, { headers: authHeaders(), timeout: 10000 });

    const profileId = created.data?.data?.id;
    if (!profileId) {
        throw new Error('Telnyx no devolvió un id al crear el Messaging Profile');
    }
    console.warn(`[TelnyxSmsProvisioning] Messaging Profile creado (${profileId}) -- fijar TELNYX_SMS_MESSAGING_PROFILE_ID en Render para no recrearlo en cada reinicio del proceso.`);
    global.__telnyxSmsMessagingProfileId = profileId;
    return profileId;
}

/**
 * Asigna el Messaging Profile al número recién comprado -- sin esto, los
 * SMS/MMS entrantes a ese número no llegan a ningún webhook nuestro.
 */
async function assignMessagingProfileToNumber(phoneNumberId, messagingProfileId) {
    await axios.patch(`${TELNYX_API_BASE}/phone_numbers/${phoneNumberId}`, {
        messaging_profile_id: messagingProfileId
    }, { headers: authHeaders(), timeout: 10000 });
}

/**
 * Orquesta las 3 llamadas reales de punta a punta para un tenant nuevo.
 * @returns {Promise<{phoneNumber: string, phoneNumberId: string, messagingProfileId: string}>}
 */
async function provisionSmsNumberForTenant({ countryCode = 'US' } = {}) {
    const messagingProfileId = await ensureMessagingProfile();
    const availableNumber = await searchAvailableNumber(countryCode, 'sms');
    const { phoneNumberId, phoneNumber } = await orderNumber(availableNumber);
    await assignMessagingProfileToNumber(phoneNumberId, messagingProfileId);
    return { phoneNumber, phoneNumberId, messagingProfileId };
}

module.exports = {
    ensureMessagingProfile,
    assignMessagingProfileToNumber,
    provisionSmsNumberForTenant
};

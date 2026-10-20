/**
 * server/services/whatsappOverageService.js
 *
 * Chequea y cobra, en tiempo real, el exceso de mensajes de WhatsApp
 * OFICIAL por arriba del regalo gratis de Meta (1.000/mes, vigente
 * desde el 1 oct 2026) -- ver sql/65_WHATSAPP_OVERAGE_BILLING.sql y
 * utils/whatsappOverageRates.js. Enganchado una sola vez en
 * adapterFactory.js, solo para los providers que realmente pasan por
 * la facturación de Meta -- Baileys nunca pasa por acá, sigue 100%
 * gratis.
 *
 * Fail-safe por diseño: si la RPC falla o hay cualquier error
 * inesperado, se deja pasar el mensaje -- nunca se bloquea una
 * conversación real por un problema interno de facturación (mismo
 * criterio ya usado en middleware/messageLimit.js).
 */
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { FREE_MESSAGES_PER_MONTH, getRateForPhone } = require('../utils/whatsappOverageRates');

const db = () => supabaseAdmin || supabase;

// Providers reales que facturan contra la WhatsApp Business Platform de
// Meta (directo o vía un BSP) -- confirmado contra adapterFactory.js.
// Zernio Instagram/Facebook y el resto de los canales quedan afuera a
// propósito: este cambio de tarifas es específico de WhatsApp.
const OFFICIAL_WHATSAPP_PROVIDERS = new Set([
    'whatsapp', 'whatsapp_cloud', 'meta', '360dialog', 'ycloud', 'zernio_whatsapp', 'telnyx_whatsapp',
]);

function isOfficialWhatsAppProvider(provider) {
    return OFFICIAL_WHATSAPP_PROVIDERS.has(String(provider || '').toLowerCase());
}

/**
 * @param {string} tenantId
 * @param {string} provider  - config.provider del adapter (ver adapterFactory.js)
 * @param {string} toPhone   - destinatario real del mensaje
 * @returns {Promise<{allowed: boolean, reason?: string}>}
 */
async function checkAndChargeOverage(tenantId, provider, toPhone) {
    if (!isOfficialWhatsAppProvider(provider)) return { allowed: true };
    if (!tenantId) return { allowed: true }; // sin tenant no hay a quién cobrarle -- no se bloquea

    const rateEntry = getRateForPhone(toPhone);
    const rate = rateEntry ? rateEntry.rate : 0; // país no verificado -> no se cobra, pero sí se cuenta

    try {
        const { data, error } = await db().rpc('consume_whatsapp_official_message', {
            p_tenant_id: tenantId,
            p_free_limit: FREE_MESSAGES_PER_MONTH,
            p_rate_usd: rate,
        });

        if (error) {
            console.warn('[WhatsAppOverage] RPC falló, se deja pasar el mensaje:', error.message);
            return { allowed: true };
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (!row || row.allowed) return { allowed: true };

        return {
            allowed: false,
            reason: `Sin saldo para seguir mandando mensajes por WhatsApp oficial este mes (ya se usaron los ${FREE_MESSAGES_PER_MONTH} gratis de Meta). Recargá saldo en Facturación.`,
        };
    } catch (err) {
        console.warn('[WhatsAppOverage] Error inesperado, se deja pasar el mensaje:', err.message);
        return { allowed: true };
    }
}

module.exports = { checkAndChargeOverage, isOfficialWhatsAppProvider, OFFICIAL_WHATSAPP_PROVIDERS };

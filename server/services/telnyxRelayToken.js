// telnyxRelayToken.js -- 13 sep 2026 (audit externo #2, CRÍTICO
// confirmado): los WebSocket de voz (telnyxConversationRelayService.js/
// dialerConversationRelayService.js) no tenían NINGUNA autenticación en
// la conexión cruda -- confiaban en tenantId/instanceId/campaignId/leadId
// que venían de la query string de la conexión WS. En el flujo diseñado
// esos valores los pone nuestro propio webhook (ya verificado con firma
// ed25519 real de Telnyx, ver telnyxVoiceRelay.js/telnyxDialerRelay.js),
// pero como la conexión WS cruda es alcanzable directo por cualquiera sin
// pasar por ese webhook, esa garantía no protegía nada -- un atacante
// podía conectarse directo con cualquier tenantId/instanceId inventado.
//
// Este token cierra el hueco: se firma UNA sola vez, del lado del
// webhook ya verificado (que sabe que la llamada es real), con una
// expiración corta -- y es lo único que los relays confían para resolver
// de qué tenant/instancia/campaña es la llamada. Nunca se lee
// tenantId/instanceId/etc. crudo de la query string para nada sensible.
//
// HMAC simple (no JWT completo -- no hace falta ninguna librería nueva,
// el payload es chico y de vida muy corta) con JWT_SECRET, que ya existe
// en este proyecto para el JWT real de sesión -- reusarlo acá no lo
// debilita (es un secreto distinto de uso, mismo criterio ya aceptado en
// otras partes de este proyecto para no pedir una env var nueva).
const crypto = require('crypto');

const SECRET = process.env.TELNYX_RELAY_TOKEN_SECRET || process.env.JWT_SECRET || '';

function base64url(input) {
    return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(input) {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
    return Buffer.from(padded, 'base64').toString('utf8');
}

function sign(payloadB64) {
    return crypto.createHmac('sha256', SECRET).update(payloadB64).digest('hex');
}

/**
 * Firma un payload chico (tenantId/instanceId, o tenantId/scriptType/
 * campaignId/leadId/collectionsAccountId) con una expiración corta.
 * @param {object} payload
 * @param {number} ttlSeconds -- 300 (5 min) de sobra para el handshake real de una llamada
 * @returns {string} token para pegar en la query string de la URL wss://
 */
function signRelayToken(payload, ttlSeconds = 300) {
    if (!SECRET) {
        console.warn('⚠️ [TelnyxRelayToken] JWT_SECRET/TELNYX_RELAY_TOKEN_SECRET no configurado -- no se puede firmar el token del relay.');
        return '';
    }
    const body = { ...payload, exp: Date.now() + ttlSeconds * 1000 };
    const payloadB64 = base64url(JSON.stringify(body));
    const sig = sign(payloadB64);
    return `${payloadB64}.${sig}`;
}

/**
 * Verifica un token del relay. Devuelve el payload real si es válido y
 * no venció, o `null` si falta, está mal formado, tiene firma inválida,
 * o ya expiró -- en cualquiera de esos casos el caller NUNCA debe confiar
 * en ningún dato crudo de la query string como alternativa.
 * @param {string} token
 * @returns {object|null}
 */
function verifyRelayToken(token) {
    if (!token || !SECRET) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;

    const expected = sign(payloadB64);
    const sigBuf = Buffer.from(sig, 'hex');
    const expectedBuf = Buffer.from(expected, 'hex');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        return null;
    }

    let body;
    try {
        body = JSON.parse(fromBase64url(payloadB64));
    } catch (e) {
        return null;
    }
    if (!body.exp || Date.now() > body.exp) return null;
    return body;
}

module.exports = { signRelayToken, verifyRelayToken };

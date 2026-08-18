// ed25519Verify.js -- núcleo genérico y correcto de verificación Ed25519,
// reusado por cualquier webhook que firme así (Telnyx, QQ, etc).
//
// 17 agosto 2026 -- confirmado con una reproducción real y aislada:
// `crypto.createVerify('ed25519')`/`createSign('ed25519')` NUNCA
// funcionan en Node -- tiran "Invalid digest" siempre, incluso con una
// firma genuinamente válida. Ed25519 es "PureEdDSA": no usa la API de
// digest incremental (createSign/createVerify, pensada para RSA/ECDSA),
// hace falta la API one-shot documentada de Node
// (`crypto.sign(null, data, key)` / `crypto.verify(null, data, key, sig)`).
// Este bug estaba en telnyxWebhook.js, telnyxCallWebhook.js y
// qqWebhook.js -- los 3 rechazaban con 403/false CUALQUIER webhook real,
// no solo los falsos, desde que se escribieron.
const crypto = require('crypto');

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

// Reconstruye el DER SPKI completo a partir de los 32 bytes RAW de la
// clave pública Ed25519 -- el prefijo es siempre el mismo para cualquier
// clave Ed25519, es parte fija del formato ASN.1, no algo específico de
// un proveedor.
function buildEd25519PublicKeyFromRaw(rawKeyBuffer) {
    if (rawKeyBuffer.length !== 32) {
        throw new Error(`Clave pública Ed25519 inválida -- se esperaban 32 bytes raw, se recibieron ${rawKeyBuffer.length}`);
    }
    const der = Buffer.concat([ED25519_SPKI_PREFIX, rawKeyBuffer]);
    return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

/**
 * Verifica una firma Ed25519 real.
 * @param {Buffer} message - el mensaje firmado (bytes exactos, sin re-encodear)
 * @param {Buffer} signature - la firma, ya decodificada a bytes
 * @param {Buffer} rawPublicKey32 - los 32 bytes raw de la clave pública
 * @returns {boolean}
 */
function verifyEd25519(message, signature, rawPublicKey32) {
    try {
        const keyObj = buildEd25519PublicKeyFromRaw(rawPublicKey32);
        return crypto.verify(null, message, keyObj, signature);
    } catch (e) {
        return false;
    }
}

module.exports = { verifyEd25519, buildEd25519PublicKeyFromRaw };

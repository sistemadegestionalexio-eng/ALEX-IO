// telnyxSignature.js -- wrapper delgado sobre ed25519Verify.js para el
// formato específico de Telnyx: TELNYX_PUBLIC_KEY son los 32 bytes RAW de
// la clave pública en base64, la firma llega en el header
// telnyx-signature-ed25519 también en base64, y el mensaje firmado es
// `${timestamp}|${rawBody}`. Ver ed25519Verify.js para el detalle del bug
// real que esto reemplaza (crypto.createVerify('ed25519') nunca funcionó).
const { verifyEd25519 } = require('./ed25519Verify');

/**
 * Verifica un webhook real de Telnyx.
 * @returns {{ok: boolean, reason?: string}}
 */
function verifyTelnyxSignature({ signature, timestamp, rawBody, publicKeyBase64 }) {
    if (!signature || !timestamp) {
        return { ok: false, reason: 'missing_signature_or_timestamp' };
    }
    try {
        const rawPub = Buffer.from(publicKeyBase64, 'base64');
        const msg = Buffer.from(`${timestamp}|${rawBody || ''}`, 'utf8');
        const sigBuf = Buffer.from(signature, 'base64');
        const ok = verifyEd25519(msg, sigBuf, rawPub);
        return ok ? { ok: true } : { ok: false, reason: 'invalid_signature' };
    } catch (e) {
        return { ok: false, reason: e.message };
    }
}

module.exports = { verifyTelnyxSignature };

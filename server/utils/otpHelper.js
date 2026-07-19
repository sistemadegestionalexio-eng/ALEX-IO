/**
 * otpHelper.js
 * Generación y verificación de códigos de un solo uso (OTP) de 6 dígitos.
 * El código nunca se guarda en texto plano -- se guarda un HMAC-SHA256
 * (con un secreto propio, no el código en sí) para que ni siquiera un
 * dump de la tabla `pending_signups` revele el código real.
 */
const crypto = require('crypto');

function getOtpSecret() {
    return process.env.OTP_HASH_SECRET || process.env.JWT_SECRET;
}

function generateOtpCode() {
    return String(crypto.randomInt(100000, 1000000)); // 6 dígitos: 100000-999999
}

function hashOtpCode(code) {
    return crypto.createHmac('sha256', getOtpSecret()).update(String(code)).digest('hex');
}

function verifyOtpCode(code, hash) {
    if (!hash) return false;
    const expected = hashOtpCode(code);
    const expectedBuf = Buffer.from(expected);
    const providedBuf = Buffer.from(String(hash));
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

module.exports = { generateOtpCode, hashOtpCode, verifyOtpCode };

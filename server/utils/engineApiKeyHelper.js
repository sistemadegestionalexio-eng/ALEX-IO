/**
 * server/utils/engineApiKeyHelper.js
 *
 * Generación y verificación de API keys para la "API motor" (ver plan en
 * elegant-pondering-babbage.md). Mismo criterio que otpHelper.js: la
 * clave NUNCA se guarda en texto plano -- solo su HMAC-SHA256, con
 * comparación en tiempo constante. A diferencia de
 * encryptionHelper.js (AES-256-GCM, reversible -- usado para
 * credenciales de canal que el backend necesita volver a leer), acá no
 * hace falta reversibilidad: la clave se muestra UNA vez al generarla,
 * después solo se verifica, igual que un hash de contraseña.
 */
const crypto = require('crypto');

function getEngineKeySecret() {
    const secret = process.env.ENGINE_API_KEY_HASH_SECRET || process.env.JWT_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('⛔ ENGINE_API_KEY_HASH_SECRET (o JWT_SECRET) es requerida en producción.');
    }
    if (!secret) {
        console.warn('⚠️  [SECURITY] ENGINE_API_KEY_HASH_SECRET/JWT_SECRET no configuradas -- usando fallback de desarrollo. NUNCA desplegar así.');
    }
    // Mismo criterio que getJwtSecret() (middleware/auth.js): nunca crashear
    // por falta de secreto fuera de producción, solo avisar fuerte.
    return secret || 'alex-io-dev-secret-2026';
}

/**
 * Genera una clave real nueva -- el caller debe mostrarla UNA vez al
 * tenant/partner y nunca más (solo se guarda el hash).
 * @returns {{plainKey: string, keyHash: string, keyPrefix: string}}
 */
function generateApiKey() {
    const raw = crypto.randomBytes(24).toString('hex'); // 48 chars
    const plainKey = `eng_live_${raw}`;
    return {
        plainKey,
        keyHash: hashApiKey(plainKey),
        keyPrefix: plainKey.slice(0, 16) // "eng_live_XXXXXXX" -- nunca alcanza para reconstruir el resto
    };
}

function hashApiKey(plainKey) {
    return crypto.createHmac('sha256', getEngineKeySecret()).update(String(plainKey)).digest('hex');
}

/**
 * Comparación en tiempo constante -- mismo patrón que verifyOtpCode().
 */
function verifyApiKey(plainKey, expectedHash) {
    if (!plainKey || !expectedHash) return false;
    const actual = hashApiKey(plainKey);
    const actualBuf = Buffer.from(actual);
    const expectedBuf = Buffer.from(String(expectedHash));
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

module.exports = { generateApiKey, hashApiKey, verifyApiKey };

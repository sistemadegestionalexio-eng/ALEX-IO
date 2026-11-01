/**
 * server/utils/tenantApiKeyHelper.js
 *
 * Generación y verificación de API keys de CUENTA COMPLETA por tenant
 * (ver sql/74_TENANT_API_KEYS.sql) -- mismo patrón ya probado en
 * producción para engine_api_keys (utils/engineApiKeyHelper.js), pero
 * esta clave tiene el MISMO alcance que la sesión normal del dueño del
 * tenant (bots, campañas, leads, call center, etc.), no un producto
 * acotado como la API motor de Puentes Globales. Pensada para que el
 * propio tenant se la dé a un agente externo (ej. su propio Claude) en
 * vez de compartir su sesión/contraseña.
 *
 * Igual que ahí: la clave NUNCA se guarda en texto plano, solo su
 * HMAC-SHA256 -- un dump de `tenant_api_keys` no revela ninguna clave
 * real.
 */
const crypto = require('crypto');

const TENANT_API_KEY_PREFIX = 'alexio_live_';

function getTenantApiKeySecret() {
    const secret = process.env.TENANT_API_KEY_HASH_SECRET || process.env.JWT_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('⛔ TENANT_API_KEY_HASH_SECRET (o JWT_SECRET) es requerida en producción.');
    }
    if (!secret) {
        console.warn('⚠️  [SECURITY] TENANT_API_KEY_HASH_SECRET/JWT_SECRET no configuradas -- usando fallback de desarrollo. NUNCA desplegar así.');
    }
    return secret || 'alex-io-dev-secret-2026';
}

/**
 * Genera una clave real nueva -- el caller debe mostrarla UNA vez al
 * tenant y nunca más (solo se guarda el hash).
 * @returns {{plainKey: string, keyHash: string, keyPrefix: string}}
 */
function generateApiKey() {
    const raw = crypto.randomBytes(32).toString('hex'); // 64 chars, 256 bits de entropía
    const plainKey = `${TENANT_API_KEY_PREFIX}${raw}`;
    return {
        plainKey,
        keyHash: hashApiKey(plainKey),
        keyPrefix: `${plainKey.slice(0, TENANT_API_KEY_PREFIX.length + 8)}...` // nunca alcanza para reconstruir el resto
    };
}

function hashApiKey(plainKey) {
    return crypto.createHmac('sha256', getTenantApiKeySecret()).update(String(plainKey)).digest('hex');
}

module.exports = { TENANT_API_KEY_PREFIX, generateApiKey, hashApiKey };

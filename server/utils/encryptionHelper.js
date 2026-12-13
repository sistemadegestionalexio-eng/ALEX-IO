/**
 * encryptionHelper.js
 * AES-256-GCM para credenciales de canales.
 *
 * Dos derivaciones de clave conviven:
 *
 *  - LEGACY (la actual): `KEY.substring(0, 32).padEnd(32, '0')`. Corta claves
 *    largas y rellena con ceros. No se puede cambiar de golpe: los datos ya
 *    cifrados quedaron así.
 *  - ESTRICTA (nueva): exige 32 bytes reales, en hex (64 chars) o base64.
 *    Se toma de ENCRYPTION_KEY_V2.
 *
 * Reglas de compatibilidad:
 *  - Si ENCRYPTION_KEY_V2 es válida, lo NUEVO se cifra en formato v2
 *    (`v2:<iv>:<tag>:<cuerpo>`) con la derivación estricta.
 *  - Si no está, todo sigue como antes (legacy).
 *  - decrypt() entiende los dos: `v2:` → estricta; el resto → legacy.
 *
 * Es fail-closed: si el cifrado o el descifrado fallan, TIRA. Nunca devuelve
 * el secreto en claro ni el cifrado como si fuera el texto.
 */

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const PREFIJO_V2 = 'v2:';

const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY;
if (!ENCRYPTION_KEY && process.env.NODE_ENV === 'production') {
    throw new Error(
        '[encryptionHelper] ENCRYPTION_KEY must be set. ' +
        'Run: openssl rand -hex 32 and add to Render environment.',
    );
}
const KEY = ENCRYPTION_KEY || 'dev-only-not-for-production';

// ── derivaciones ──────────────────────────────────────────────────────────

function claveLegacy() {
    return Buffer.from(KEY.substring(0, 32).padEnd(32, '0'));
}

/**
 * 32 bytes reales o null. Acepta 64 hex o base64 de 32 bytes.
 */
function claveEstricta(material) {
    if (!material || typeof material !== 'string') return null;
    const limpio = material.trim();
    if (/^[0-9a-f]{64}$/i.test(limpio)) return Buffer.from(limpio, 'hex');
    try {
        const b = Buffer.from(limpio, 'base64');
        if (b.length === 32) return b;
    } catch (_) {
        /* no es base64 válido */
    }
    return null;
}

const KEY_V2 = claveEstricta(process.env.ENCRYPTION_KEY_V2);

// ── cifrado ───────────────────────────────────────────────────────────────

function encrypt(text) {
    if (!text) return '';
    try {
        const iv = crypto.randomBytes(12);
        const clave = KEY_V2 || claveLegacy();
        const prefijo = KEY_V2 ? PREFIJO_V2 : '';
        const cipher = crypto.createCipheriv(ALGORITHM, clave, iv);
        let cuerpo = cipher.update(text, 'utf8', 'hex');
        cuerpo += cipher.final('hex');
        const tag = cipher.getAuthTag();
        return `${prefijo}${iv.toString('hex')}:${tag.toString('hex')}:${cuerpo}`;
    } catch (err) {
        // Fail-closed: NUNCA devolver el secreto en claro.
        throw new Error(`[Encryption] No se pudo cifrar: ${err.message}`);
    }
}

// ── descifrado ────────────────────────────────────────────────────────────

// Formato GCM sin prefijo: iv(12B=24 hex):tag(16B=32 hex):cuerpo hex.
const FORMATO_GCM = /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i;
// Formato viejo CBC: dos bloques hex.
const FORMATO_CBC = /^[0-9a-f]+:[0-9a-f]+$/i;

function descifrarGCM(clave, ivHex, tagHex, cuerpoHex) {
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const decipher = crypto.createDecipheriv(ALGORITHM, clave, iv);
    decipher.setAuthTag(tag);
    let salida = decipher.update(cuerpoHex, 'hex', 'utf8');
    salida += decipher.final('utf8');
    return salida;
}

function decrypt(encryptedData) {
    if (!encryptedData || typeof encryptedData !== 'string') return encryptedData;

    // 1. Formato nuevo.
    if (encryptedData.startsWith(PREFIJO_V2)) {
        const resto = encryptedData.slice(PREFIJO_V2.length);
        if (!FORMATO_GCM.test(resto)) {
            throw new Error('[Encryption] Formato v2 inválido');
        }
        if (!KEY_V2) {
            throw new Error(
                '[Encryption] Dato en formato v2 pero falta ENCRYPTION_KEY_V2 ' +
                'válida (64 hex o base64 de 32 bytes)',
            );
        }
        const [ivHex, tagHex, cuerpoHex] = resto.split(':');
        try {
            return descifrarGCM(KEY_V2, ivHex, tagHex, cuerpoHex);
        } catch (err) {
            throw new Error(`[Encryption] No se pudo descifrar: ${err.message}`);
        }
    }

    if (!encryptedData.includes(':')) return encryptedData;

    // 2. Texto plano que casualmente tiene ':' (JSON, URL): NO es un cifrado.
    if (!FORMATO_GCM.test(encryptedData)) {
        if (FORMATO_CBC.test(encryptedData)) {
            throw new Error(
                '[Encryption] Token en formato CBC viejo: hay que migrarlo ' +
                '(scripts/re-cifrar-a-v2.js)',
            );
        }
        return encryptedData;
    }

    // 3. Formato legacy GCM.
    const [ivHex, tagHex, cuerpoHex] = encryptedData.split(':');
    try {
        return descifrarGCM(claveLegacy(), ivHex, tagHex, cuerpoHex);
    } catch (err) {
        throw new Error(`[Encryption] No se pudo descifrar: ${err.message}`);
    }
}

module.exports = {
    encrypt,
    decrypt,
    PREFIJO_V2,
    claveLegacy,
    claveEstricta,
    tieneClaveV2: () => KEY_V2 !== null,
};

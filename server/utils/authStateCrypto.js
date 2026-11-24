/**
 * Cifrado en reposo del estado de autenticación de WhatsApp (Baileys).
 *
 * El estado (`noiseKey`, `signedIdentityKey`, pre-keys) vive en
 * `whatsapp_auth_state.data` y hoy está en texto plano: con eso se puede levantar
 * la sesión de WhatsApp de un cliente.
 *
 * Formato cifrado: `v1:<iv_b64>:<tag_b64>:<ct_b64>` (AES-256-GCM).
 * El tipo del JSON distingue sin ambigüedad y sin columna extra:
 *   - `object`            -> fila vieja, en texto plano
 *   - `string` con `v1:`  -> cifrada
 *
 * SIN `AUTH_STATE_KEY` el módulo es INERTE: devuelve todo tal cual. Así el primer
 * deploy no cambia ningún comportamiento, y encender el cifrado es solo cargar la
 * variable en el entorno.
 *
 * Clave: 32 bytes en base64 (`openssl rand -base64 32`).
 */
const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const PREFIX = 'v1';
const IV_BYTES = 12;

let cachedKey;
let warnedMissing = false;

function getKey() {
    if (cachedKey !== undefined) return cachedKey;

    const raw = process.env.AUTH_STATE_KEY;
    if (!raw || !raw.trim()) {
        cachedKey = null;
        if (!warnedMissing && process.env.NODE_ENV === 'production') {
            warnedMissing = true;
            console.warn('[AuthStateCrypto] AUTH_STATE_KEY no configurada: el estado de WhatsApp se guarda SIN cifrar.');
        }
        return cachedKey;
    }

    const buf = Buffer.from(raw.trim(), 'base64');
    if (buf.length !== 32) {
        throw new Error(
            `[AuthStateCrypto] AUTH_STATE_KEY debe ser 32 bytes en base64 (son ${buf.length}).`
        );
    }
    cachedKey = buf;
    return cachedKey;
}

/** true si hay clave configurada y válida. No la valida dos veces. */
function isEnabled() {
    return getKey() !== null;
}

/** true si el valor leído de la base está cifrado. */
function isEncrypted(value) {
    return typeof value === 'string' && value.startsWith(PREFIX + ':');
}

/** Cifra un objeto. Sin clave configurada devuelve el objeto sin tocar (inerte). */
function encryptState(value) {
    const key = getKey();
    if (!key) return value;

    const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);

    return [
        PREFIX,
        iv.toString('base64'),
        cipher.getAuthTag().toString('base64'),
        ciphertext.toString('base64'),
    ].join(':');
}

/**
 * Descifra. Falla cerrado: si el tag no valida o la clave no corresponde, LANZA.
 * Nunca devuelve basura ni el texto cifrado como si fuera el valor real.
 */
function decryptState(payload) {
    const partes = String(payload).split(':');
    if (partes.length !== 4 || partes[0] !== PREFIX) {
        throw new Error('[AuthStateCrypto] Formato de estado cifrado desconocido.');
    }

    const key = getKey();
    if (!key) {
        throw new Error('[AuthStateCrypto] Estado cifrado y AUTH_STATE_KEY ausente: no se puede leer.');
    }

    const [, ivB64, tagB64, ctB64] = partes;
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));

    const plaintext = Buffer.concat([
        decipher.update(Buffer.from(ctB64, 'base64')),
        decipher.final(),
    ]);

    return JSON.parse(plaintext.toString('utf8'));
}

/** Compatibilidad: acepta filas viejas (objeto) y nuevas (string cifrado). */
function unwrap(value) {
    if (isEncrypted(value)) return decryptState(value);
    return value;
}

/** Solo para tests: olvida la clave cacheada. */
function _resetCache() {
    cachedKey = undefined;
    warnedMissing = false;
}

module.exports = {
    isEnabled,
    isEncrypted,
    encryptState,
    decryptState,
    unwrap,
    _resetCache,
};

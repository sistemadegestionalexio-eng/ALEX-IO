/**
 * encryptionHelper.js
 * Specialized utility for AES-256-GCM encryption of sensitive credentials.
 */

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';

const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY;
if (!ENCRYPTION_KEY && process.env.NODE_ENV === 'production') {
    throw new Error(
        '[encryptionHelper] ENCRYPTION_KEY must be set. ' +
        'Run: openssl rand -hex 16 and add to Render environment.'
    );
}
const KEY = ENCRYPTION_KEY || 'dev-only-not-for-production';

function encrypt(text) {
    if (!text) return '';
    try {
        const key = Buffer.from(KEY.substring(0, 32).padEnd(32, '0'));
        const iv  = crypto.randomBytes(12); // GCM usa IV de 12 bytes
        
        const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
        let encrypted = cipher.update(text, 'utf8', 'hex');
        encrypted += cipher.final('hex');
        
        const authTag = cipher.getAuthTag();
        
        // Formato: iv:authTag:encrypted
        return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
    } catch (err) {
        // Fail-closed: NUNCA devolver el secreto en claro. Si el cifrado falla,
        // que el llamador se entere en vez de guardar el token sin cifrar.
        throw new Error(`[Encryption] No se pudo cifrar: ${err.message}`);
    }
}

// Formato real de un cifrado nuestro: iv(12B=24 hex):tag(16B=32 hex):cuerpo hex.
const FORMATO_GCM = /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/i;
// Formato viejo CBC: dos bloques hex. Se detecta para mandarlo a migrar.
const FORMATO_CBC = /^[0-9a-f]+:[0-9a-f]+$/i;

function decrypt(encryptedData) {
    if (!encryptedData || !encryptedData.includes(':')) return encryptedData;

    // Texto plano que casualmente tiene ':' (un JSON, una URL, un token con
    // dos puntos): NO es un cifrado. Se devuelve tal cual, explicitamente.
    if (!FORMATO_GCM.test(encryptedData)) {
        if (FORMATO_CBC.test(encryptedData)) {
            throw new Error(
                '[Encryption] Token en formato CBC viejo: hay que migrarlo ' +
                '(scripts/migrate-encryption-cbc-to-gcm.js)',
            );
        }
        return encryptedData;
    }

    try {
        const key = Buffer.from(KEY.substring(0, 32).padEnd(32, '0'));
        const [ivHex, authTagHex, encrypted] = encryptedData.split(':');

        const iv      = Buffer.from(ivHex, 'hex');
        const authTag = Buffer.from(authTagHex, 'hex');

        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(authTag);

        let decrypted = decipher.update(encrypted, 'hex', 'utf8');
        decrypted += decipher.final('utf8');

        return decrypted;
    } catch (err) {
        // Fail-closed: si tiene formato de cifrado y no descifra (clave ajena,
        // dato manipulado), es un ERROR. Devolverlo enmascaraba el problema.
        throw new Error(`[Encryption] No se pudo descifrar: ${err.message}`);
    }
}

module.exports = { encrypt, decrypt };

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
        console.error('[Encryption] Encrypt failed:', err.message);
        return text;
    }
}

function decrypt(encryptedData) {
    if (!encryptedData || !encryptedData.includes(':')) return encryptedData;
    try {
        const parts = encryptedData.split(':');
        // Si tiene solo 2 partes (iv:encrypted), probablemente es el formato viejo CBC.
        if (parts.length === 2) {
            console.error('[Encryption] Warning: Attempting to decrypt old CBC token with GCM logic.');
            // En un escenario real, aquí podríamos tener un fallback o simplemente fallar.
            return encryptedData; 
        }

        const key = Buffer.from(KEY.substring(0, 32).padEnd(32, '0'));
        const [ivHex, authTagHex, encrypted] = parts;
        
        const iv      = Buffer.from(ivHex, 'hex');
        const authTag = Buffer.from(authTagHex, 'hex');
        
        const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
        decipher.setAuthTag(authTag);
        
        let decrypted = decipher.update(encrypted, 'hex', 'utf8');
        decrypted += decipher.final('utf8');
        
        return decrypted;
    } catch (err) {
        console.error('[Encryption] Decrypt failed:', err.message);
        return encryptedData;
    }
}

module.exports = { encrypt, decrypt };

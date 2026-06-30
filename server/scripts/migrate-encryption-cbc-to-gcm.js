/**
 * Script de migración manual para pasar los tokens de AES-256-CBC a AES-256-GCM.
 * Se debe correr manualmente fuera de horario pico.
 */
require('dotenv').config({ path: '../.env' });
const { supabaseAdmin } = require('../services/supabaseClient');
const crypto = require('crypto');
const { encrypt } = require('../utils/encryptionHelper'); // Usa la nueva función GCM

const OLD_ALGORITHM = 'aes-256-cbc';
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'default-f81d4fae-7dec-11d0-a765-00a0c91e6bf6';

// Función vieja CBC
function decryptOldCBC(text) {
    if (!text || !text.includes(':')) return text;
    try {
        const textParts = text.split(':');
        if (textParts.length !== 2) throw new Error('No es formato CBC');
        
        const iv = Buffer.from(textParts[0], 'hex');
        const encryptedText = Buffer.from(textParts[1], 'hex');
        const decipher = crypto.createDecipheriv(OLD_ALGORITHM, Buffer.from(ENCRYPTION_KEY.substring(0, 32).padEnd(32, '0')), iv);
        
        let decrypted = decipher.update(encryptedText);
        decrypted = Buffer.concat([decrypted, decipher.final()]);
        return decrypted.toString();
    } catch (err) {
        throw new Error('Fallo al descifrar CBC: ' + err.message);
    }
}

async function runMigration() {
    console.log('Iniciando migración de CBC a GCM...');

    const { data: accounts, error } = await supabaseAdmin
        .from('meta_accounts')
        .select('id, access_token_encrypted');

    if (error) {
        console.error('Error obteniendo cuentas:', error);
        return;
    }

    console.log(`Se encontraron ${accounts.length} cuentas de Meta para verificar.`);
    let migratedCount = 0;
    let failedCount = 0;

    for (const account of accounts) {
        const token = account.access_token_encrypted;
        
        // Verificar si ya está en GCM (3 partes)
        if (token && token.split(':').length === 3) {
            console.log(`[SKIP] ID ${account.id} ya usa GCM.`);
            continue;
        }

        try {
            // 1. Descifrar con la lógica antigua
            const plainText = decryptOldCBC(token);
            
            // 2. Cifrar con GCM
            const newEncryptedToken = encrypt(plainText);
            
            // 3. Guardar en BD
            await supabaseAdmin.from('meta_accounts')
                .update({ access_token_encrypted: newEncryptedToken })
                .eq('id', account.id);
            
            console.log(`[OK] ID ${account.id} migrado a GCM exitosamente.`);
            migratedCount++;
        } catch (err) {
            console.error(`[ERROR] ID ${account.id} falló la migración:`, err.message);
            failedCount++;
        }
    }

    console.log('\n--- Resumen de Migración ---');
    console.log(`Migrados con éxito: ${migratedCount}`);
    console.log(`Fallidos: ${failedCount}`);
    console.log('----------------------------\n');
}

runMigration().catch(console.error);

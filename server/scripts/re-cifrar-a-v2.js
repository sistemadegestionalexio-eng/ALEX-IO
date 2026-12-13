#!/usr/bin/env node
/**
 * re-cifrar-a-v2.js — pasa las credenciales del formato legacy a v2.
 *
 * Por qué: la derivación vieja de la clave (`substring(0, 32).padEnd(32, '0')`)
 * corta claves largas y rellena con ceros. La nueva exige 32 bytes reales y
 * deja el dato marcado con `v2:`, para poder convivir con lo viejo mientras
 * se migra.
 *
 * No adivina tablas ni columnas: se las pasás vos, de a una, después de
 * auditarlas:
 *
 *   node scripts/re-cifrar-a-v2.js --tabla meta_accounts --columna access_token_encrypted
 *   node scripts/re-cifrar-a-v2.js --tabla meta_accounts --columna access_token_encrypted --aplicar
 *
 * Requiere:
 *   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY  (en ../.env)
 *   ENCRYPTION_KEY                            (la vieja, para leer)
 *   ENCRYPTION_KEY_V2                         (64 hex o base64 de 32 bytes)
 *
 * Por defecto NO escribe: sin --aplicar es un ensayo.
 */

require('dotenv').config({ path: '../.env' });

const { supabaseAdmin } = require('../services/supabaseClient');
const { encrypt, decrypt, PREFIJO_V2, tieneClaveV2 } = require('../utils/encryptionHelper');

const TAMANO_PAGINA = 200;

function argumento(nombre) {
    const i = process.argv.indexOf(`--${nombre}`);
    return i >= 0 ? process.argv[i + 1] : null;
}

function log(...args) {
    console.log('[re-cifrado]', ...args);
}

async function main() {
    const tabla = argumento('tabla');
    const columna = argumento('columna');
    const aplicar = process.argv.includes('--aplicar');

    if (!tabla || !columna) {
        console.error('Uso: node scripts/re-cifrar-a-v2.js --tabla <tabla> --columna <columna> [--aplicar]');
        process.exit(1);
    }
    if (!tieneClaveV2()) {
        console.error('Falta ENCRYPTION_KEY_V2 válida (64 hex o base64 de 32 bytes).');
        console.error('Generá una con: openssl rand -hex 32');
        process.exit(1);
    }
    if (!supabaseAdmin) {
        console.error('Falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.');
        process.exit(1);
    }

    log(`tabla=${tabla} columna=${columna} modo=${aplicar ? 'APLICAR' : 'seco (no escribe)'}`);

    let desde = 0;
    let total = 0;
    let yaV2 = 0;
    let migradas = 0;
    let ilegibles = 0;
    let vacias = 0;

    for (;;) {
        const { data, error } = await supabaseAdmin
            .from(tabla)
            .select(`id, ${columna}`)
            .not(columna, 'is', null)
            .order('id', { ascending: true })
            .range(desde, desde + TAMANO_PAGINA - 1);

        if (error) {
            console.error('[re-cifrado] Error leyendo:', error.message);
            process.exit(1);
        }
        if (!data || data.length === 0) break;

        for (const fila of data) {
            total += 1;
            const valor = fila[columna];
            if (!valor || typeof valor !== 'string') continue;
            if (valor.startsWith(PREFIJO_V2)) { yaV2 += 1; continue; }

            let plano;
            try {
                plano = decrypt(valor);
            } catch (err) {
                ilegibles += 1;
                log(`id=${fila.id}: no se pudo leer (${err.message})`);
                continue;
            }
            if (!plano) { vacias += 1; continue; }

            if (!aplicar) {
                migradas += 1;
                continue;
            }

            const nuevo = encrypt(plano);
            if (!nuevo.startsWith(PREFIJO_V2)) {
                console.error('[re-cifrado] encrypt() devolvió un valor sin prefijo v2: aborto');
                process.exit(1);
            }
            const { error: errUpdate } = await supabaseAdmin
                .from(tabla)
                .update({ [columna]: nuevo })
                .eq('id', fila.id);
            if (errUpdate) {
                console.error(`[re-cifrado] Error escribiendo id=${fila.id}:`, errUpdate.message);
                process.exit(1);
            }
            migradas += 1;
        }

        if (data.length < TAMANO_PAGINA) break;
        desde += TAMANO_PAGINA;
    }

    log('--- resumen ---');
    log(`filas con valor:   ${total}`);
    log(`ya en v2:          ${yaV2}`);
    log(`a migrar:          ${migradas}`);
    log(`vacías:            ${vacias}`);
    log(`no se pudieron leer: ${ilegibles}`);
    if (!aplicar) {
        log('modo seco: no se escribió nada. Agregá --aplicar para migrar de verdad.');
    }
    if (ilegibles > 0) {
        log('ATENCIÓN: hay filas que no se pudieron leer. Revisarlas ANTES de --aplicar.');
    }
    process.exit(ilegibles > 0 ? 2 : 0);
}

main().catch((err) => {
    console.error('[re-cifrado] Falló:', err.message);
    process.exit(1);
});

/**
 * Migración de whatsapp_sessions.credentials_encrypted de texto plano a
 * AES-256-GCM (ver utils/encryptionHelper.js). Ítem 2 del pedido del dueño
 * (12 dic 2026): las migraciones existentes en esta carpeta tocan otras
 * tablas/columnas (migrateAuthStateEncryption.js -> whatsapp_auth_state;
 * migrate-encryption-cbc-to-gcm.js -> meta_accounts.access_token_encrypted) --
 * ninguna cubre whatsapp_sessions.credentials_encrypted, que hoy tiene
 * ~3.113 filas en claro.
 *
 * Uso:
 *   node scripts/migrar-credenciales-a-cifrado.js             # seco (no escribe)
 *   node scripts/migrar-credenciales-a-cifrado.js --aplicar   # migra de verdad
 *   node scripts/migrar-credenciales-a-cifrado.js --lote=100  # tamaño de lote
 *
 * Reglas del pedido, todas implementadas:
 * 1. --seco por defecto: sin --aplicar explícito, no escribe nada.
 * 2. Round-trip real: cada fila se cifra en memoria y se descifra de
 *    vuelta; si UNA sola no vuelve igual, aborta sin escribir nada.
 * 3. Idempotente: lo ya cifrado (3 segmentos hex) se detecta y se
 *    saltea -- correrlo dos veces no cifra dos veces.
 * 4. Conteo antes y después por consola: en claro / cifradas / salteadas
 *    / fallidas.
 * 5. Copia previa de las filas afectadas a un archivo, antes de escribir.
 * 6. Por tandas, con un tope configurable (--lote).
 *
 * Lo que este script NO decide por vos: con clientes reales de por
 * medio, esto se corre primero contra una base de prueba, nunca directo
 * a producción. Una fila mal cifrada pierde la sesión de WhatsApp de ese
 * comercio y hay que revincular el número. Mirá la línea de "Supabase
 * destino" antes de pasar --aplicar.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const { encrypt, decrypt } = require('../utils/encryptionHelper');

const TABLA = 'whatsapp_sessions';
const BACKUP_DIR = path.join(__dirname, 'output');

function pareceCifrado(valor) {
    if (typeof valor !== 'string') return false;
    const partes = valor.split(':');
    return partes.length === 3 && partes.every((p) => /^[0-9a-f]+$/i.test(p));
}

/** Lee todas las filas con credentials_encrypted no nulo, paginando de a `lote`. */
async function leerFilas(supabase, lote) {
    const filas = [];
    let desde = 0;
    for (;;) {
        const { data, error } = await supabase
            .from(TABLA)
            .select('id, instance_id, credentials_encrypted')
            .order('id', { ascending: true })
            .range(desde, desde + lote - 1);
        if (error) throw new Error(`Error leyendo ${TABLA}: ${error.message}`);
        if (!data || data.length === 0) break;
        filas.push(...data);
        if (data.length < lote) break;
        desde += lote;
    }
    return filas;
}

/**
 * Separa en claro / ya cifradas, y hace el round-trip de verificación de
 * las que están en claro. Lanza (sin tocar nada afuera) si UNA sola fila
 * no vuelve igual tras cifrar/descifrar.
 */
function clasificarYVerificar(filas) {
    const conCredenciales = filas.filter((f) => f.credentials_encrypted);
    const yaCifradas = conCredenciales.filter((f) => pareceCifrado(f.credentials_encrypted));
    const enClaro = conCredenciales.filter((f) => !pareceCifrado(f.credentials_encrypted));

    const verificadas = [];
    for (const fila of enClaro) {
        const original = fila.credentials_encrypted;
        const cifrado = encrypt(original);
        const vuelta = decrypt(cifrado);
        if (vuelta !== original) {
            throw new Error(
                `ABORTADO: id=${fila.id} (instance_id=${fila.instance_id}) no vuelve igual tras cifrar/descifrar. No se escribió nada.`
            );
        }
        verificadas.push({ ...fila, cifrado });
    }

    return { conCredenciales, yaCifradas, enClaro, verificadas };
}

/** Copia previa de las filas que se van a tocar, antes de escribir nada. */
function guardarBackup(enClaro, backupDir) {
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `whatsapp_sessions-backup-${Date.now()}.json`);
    fs.writeFileSync(backupPath, JSON.stringify(enClaro, null, 2));
    return backupPath;
}

/** Escribe las filas verificadas por tandas, contando éxitos/fallos. */
async function escribirPorTandas(supabase, verificadas, lote, logger) {
    let migradas = 0;
    let fallidas = 0;
    for (const fila of verificadas) {
        const { error } = await supabase.from(TABLA).update({ credentials_encrypted: fila.cifrado }).eq('id', fila.id);
        if (error) {
            fallidas++;
            logger(`[Migración] id=${fila.id} falló al escribir (${migradas} ya migradas antes de esto): ${error.message}`);
            continue;
        }
        migradas++;
        if (migradas % lote === 0) logger(`[Migración] ${migradas}/${verificadas.length}...`);
    }
    return { migradas, fallidas };
}

/**
 * Corre la migración completa. Inyectable (supabase, backupDir, logger)
 * para poder testear con un Supabase falso -- no hay base de prueba real
 * disponible en este entorno, así que los tests mockean el cliente,
 * mismo patrón que el resto de tests del repo (ver tests/hotLeadAlertService.test.js).
 */
async function ejecutar({ supabase, aplicar = false, lote = 200, backupDir = BACKUP_DIR, logger = console.log }) {
    logger(`[Migración] modo: ${aplicar ? 'APLICAR (escribe de verdad)' : 'SECO (no escribe)'} · lote: ${lote}`);

    const filas = await leerFilas(supabase, lote);
    const { conCredenciales, yaCifradas, enClaro, verificadas } = clasificarYVerificar(filas);

    logger('');
    logger(`[Migración] filas leídas:         ${filas.length}`);
    logger(`[Migración] con credenciales:     ${conCredenciales.length}`);
    logger(`[Migración] ya cifradas (saltea): ${yaCifradas.length}`);
    logger(`[Migración] en claro (a migrar):  ${enClaro.length}`);

    if (enClaro.length === 0) {
        logger('[Migración] Nada para migrar. Listo.');
        return { enClaro: 0, yaCifradas: yaCifradas.length, migradas: 0, fallidas: 0, backupPath: null };
    }

    logger(`[Migración] round-trip de las ${verificadas.length} filas en claro: todas vuelven igual. OK.`);

    if (!aplicar) {
        logger('[Migración] (seco) Agregá --aplicar para migrar de verdad.');
        return { enClaro: enClaro.length, yaCifradas: yaCifradas.length, migradas: 0, fallidas: 0, backupPath: null };
    }

    const backupPath = guardarBackup(enClaro, backupDir);
    logger(`[Migración] Copia previa de ${enClaro.length} filas guardada en ${backupPath}`);

    const { migradas, fallidas } = await escribirPorTandas(supabase, verificadas, lote, logger);

    logger('');
    logger(`[Migración] migradas:  ${migradas}`);
    logger(`[Migración] salteadas: ${yaCifradas.length}`);
    logger(`[Migración] fallidas:  ${fallidas}`);
    logger(`[Migración] backup:    ${backupPath}`);
    if (fallidas > 0) {
        logger('[Migración] Volvé a correrlo: las fallidas se reintentan (quedaron en texto plano).');
    }

    return { enClaro: enClaro.length, yaCifradas: yaCifradas.length, migradas, fallidas, backupPath };
}

async function main() {
    const args = process.argv.slice(2);
    const aplicar = args.includes('--aplicar');
    const lote = Number((args.find((a) => a.startsWith('--lote=')) || '').split('=')[1]) || 200;

    const URL = process.env.SUPABASE_URL;
    const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!URL || !KEY) {
        console.error('[Migración] Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno.');
        process.exit(1);
    }
    console.log(`[Migración] Supabase destino: ${URL}`);

    const { createClient } = require('@supabase/supabase-js');
    const supabase = createClient(URL, KEY, { auth: { persistSession: false } });

    try {
        await ejecutar({ supabase, aplicar, lote });
    } catch (e) {
        console.error('[Migración] Falló:', e.message);
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { ejecutar, pareceCifrado, clasificarYVerificar, leerFilas, guardarBackup, escribirPorTandas };

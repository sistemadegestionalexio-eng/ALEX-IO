/**
 * Migración del estado de autenticación de WhatsApp a formato cifrado.
 *
 * Uso:
 *   node scripts/migrateAuthStateEncryption.js            # dry-run (no escribe)
 *   node scripts/migrateAuthStateEncryption.js --apply    # migra de verdad
 *   node scripts/migrateAuthStateEncryption.js --lote=100 # tamaño de lote
 *
 * Reglas de diseño (ver diseno-cifrado-whatsapp-auth-state.md):
 * - Idempotente: solo toca filas con `data` OBJETO. Las cifradas son string y se saltean.
 * - Optimista: el UPDATE filtra por `updated_at`. Si Baileys escribió mientras tanto,
 *   la fila cambió y se saltea, en vez de pisar una clave nueva y tumbar la sesión.
 * - Nunca imprime contenido: solo cuenta.
 *
 * REQUIERE `AUTH_STATE_KEY` configurada: sin clave el módulo es inerte y no cifraría nada.
 */
const { createClient } = require('@supabase/supabase-js');
const { encryptState, isEnabled, isEncrypted } = require('../utils/authStateCrypto');

const TABLA = 'whatsapp_auth_state';
const args = process.argv.slice(2);
const APLICAR = args.includes('--apply');
const LOTE = Number((args.find(a => a.startsWith('--lote=')) || '').split('=')[1]) || 200;

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function main() {
    if (!URL || !KEY) {
        console.error('Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno.');
        process.exit(1);
    }
    if (!isEnabled()) {
        console.error('AUTH_STATE_KEY no está configurada (o no son 32 bytes en base64).');
        console.error('Sin clave el cifrado es inerte: la migración no haría nada. Aborta.');
        process.exit(1);
    }

    const supabase = createClient(URL, KEY, { auth: { persistSession: false } });

    console.log(`[Migración] modo: ${APLICAR ? 'APLICAR' : 'DRY-RUN (no escribe)'} · lote: ${LOTE}`);

    let desde = 0;
    let total = 0, enClaro = 0, yaCifradas = 0, migradas = 0, salteadas = 0, fallidas = 0;

    for (;;) {
        const { data: filas, error } = await supabase
            .from(TABLA)
            .select('instance_id, key_name, data, updated_at')
            .order('instance_id', { ascending: true })
            .order('key_name', { ascending: true })
            .range(desde, desde + LOTE - 1);

        if (error) {
            console.error('[Migración] Error leyendo:', error.message);
            process.exit(1);
        }
        if (!filas || filas.length === 0) break;

        total += filas.length;

        for (const fila of filas) {
            if (isEncrypted(fila.data)) { yaCifradas++; continue; }
            if (typeof fila.data !== 'object' || fila.data === null) { yaCifradas++; continue; }

            enClaro++;
            if (!APLICAR) continue;

            let cifrado;
            try {
                cifrado = encryptState(fila.data);
            } catch (e) {
                fallidas++;
                console.error(`[Migración] No se pudo cifrar ${fila.instance_id}/${fila.key_name}: ${e.message}`);
                continue;
            }

            // Optimista: si `updated_at` cambió, Baileys escribió y esta fila ya no es la que leímos.
            const { data: tocadas, error: errUpd } = await supabase
                .from(TABLA)
                .update({ data: cifrado, updated_at: new Date().toISOString() })
                .eq('instance_id', fila.instance_id)
                .eq('key_name', fila.key_name)
                .eq('updated_at', fila.updated_at)
                .select('instance_id');

            if (errUpd) {
                fallidas++;
                console.error(`[Migración] Error escribiendo ${fila.instance_id}/${fila.key_name}: ${errUpd.message}`);
                continue;
            }
            if (!tocadas || tocadas.length === 0) { salteadas++; continue; }
            migradas++;
        }

        if (filas.length < LOTE) break;
        desde += LOTE;
    }

    console.log('');
    console.log(`[Migración] filas leídas:        ${total}`);
    console.log(`[Migración] en claro:            ${enClaro}`);
    console.log(`[Migración] ya cifradas:         ${yaCifradas}`);
    if (APLICAR) {
        console.log(`[Migración] migradas:            ${migradas}`);
        console.log(`[Migración] salteadas (cambiaron): ${salteadas}`);
        console.log(`[Migración] fallidas:            ${fallidas}`);
        if (salteadas > 0) {
            console.log('[Migración] Volvé a correrlo: las salteadas se reintentan en la próxima pasada.');
        }
    } else {
        console.log(`[Migración] (dry-run) se cifrarían: ${enClaro} filas. Agregá --apply para hacerlo.`);
    }
}

main().catch((e) => {
    console.error('[Migración] Falló:', e.message);
    process.exit(1);
});

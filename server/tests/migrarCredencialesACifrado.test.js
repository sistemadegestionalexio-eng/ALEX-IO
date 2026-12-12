/**
 * tests/migrarCredencialesACifrado.test.js — ítem 2 del pedido del dueño
 * (12 dic 2026): scripts/migrar-credenciales-a-cifrado.js.
 *
 * No hay una base de prueba real disponible en este entorno -- se usa un
 * Supabase falso en memoria (mismo patrón que tests/hotLeadAlertService.test.js),
 * no una base real. La corrida real contra una base de prueba de verdad
 * queda pendiente del dueño (ver docs/PENDIENTES-ALEXIO.md, ítem 3: "con
 * clientes reales de por medio, esto se corre primero en una base de
 * prueba, no en producción").
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { ejecutar, pareceCifrado } = require('../scripts/migrar-credenciales-a-cifrado');
const { encrypt } = require('../utils/encryptionHelper');

function buildFakeSupabase(filasIniciales) {
    // Copia profunda simple -- cada test parte de su propio estado, y las
    // escrituras del script se reflejan acá para poder re-ejecutar y
    // comprobar idempotencia.
    const filas = filasIniciales.map((f) => ({ ...f }));
    return {
        _filas: filas,
        from(table) {
            if (table !== 'whatsapp_sessions') throw new Error(`tabla inesperada en el test: ${table}`);
            return {
                select: () => ({
                    order: () => ({
                        range: async (desde, hasta) => ({
                            data: filas.slice(desde, hasta + 1),
                            error: null,
                        }),
                    }),
                }),
                update: (payload) => ({
                    eq: async (_col, id) => {
                        const fila = filas.find((f) => f.id === id);
                        if (!fila) return { error: { message: `id ${id} no encontrado` } };
                        fila.credentials_encrypted = payload.credentials_encrypted;
                        return { error: null };
                    },
                }),
            };
        },
    };
}

function sinLogs() {
    const lineas = [];
    return { logger: (...a) => lineas.push(a.join(' ')), lineas };
}

test('pareceCifrado -- detecta el formato real iv:authTag:cifrado, y nada más', () => {
    assert.equal(pareceCifrado(encrypt('hola')), true);
    assert.equal(pareceCifrado('texto plano cualquiera'), false);
    assert.equal(pareceCifrado('a:b'), false, 'solo 2 segmentos no cuenta');
    assert.equal(pareceCifrado('zz:zz:zz'), false, 'no son hex válidos');
    assert.equal(pareceCifrado(null), false);
    assert.equal(pareceCifrado(123), false);
});

test('modo seco (default): detecta texto plano pero NO escribe nada', async () => {
    const fake = buildFakeSupabase([
        { id: 1, instance_id: 'bot_1', credentials_encrypted: '{"token":"en-claro-1"}' },
        { id: 2, instance_id: 'bot_2', credentials_encrypted: '{"token":"en-claro-2"}' },
    ]);
    const { logger } = sinLogs();

    const resultado = await ejecutar({ supabase: fake, aplicar: false, lote: 200, logger });

    assert.equal(resultado.enClaro, 2);
    assert.equal(resultado.migradas, 0);
    assert.equal(resultado.backupPath, null, 'en seco no debe crear backup');
    assert.equal(fake._filas[0].credentials_encrypted, '{"token":"en-claro-1"}', 'sin --aplicar, la fila no cambia');
    assert.equal(fake._filas[1].credentials_encrypted, '{"token":"en-claro-2"}');
});

test('--aplicar: migra las filas en claro y deja un backup previo', async () => {
    const fake = buildFakeSupabase([
        { id: 1, instance_id: 'bot_1', credentials_encrypted: '{"token":"en-claro-1"}' },
    ]);
    const { logger } = sinLogs();
    const backupDir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'migr-test-'));

    const resultado = await ejecutar({ supabase: fake, aplicar: true, lote: 200, backupDir, logger });

    assert.equal(resultado.migradas, 1);
    assert.equal(resultado.fallidas, 0);
    assert.ok(resultado.backupPath, 'debe reportar la ruta del backup');
    assert.ok(require('node:fs').existsSync(resultado.backupPath), 'el archivo de backup debe existir de verdad');
    assert.ok(pareceCifrado(fake._filas[0].credentials_encrypted), 'la fila real debe terminar cifrada');

    const backupContenido = JSON.parse(require('node:fs').readFileSync(resultado.backupPath, 'utf8'));
    assert.equal(backupContenido[0].credentials_encrypted, '{"token":"en-claro-1"}', 'el backup guarda el valor ORIGINAL en claro, no el cifrado');
});

test('idempotente: correrlo una segunda vez no vuelve a cifrar lo ya cifrado', async () => {
    const fake = buildFakeSupabase([
        { id: 1, instance_id: 'bot_1', credentials_encrypted: '{"token":"en-claro-1"}' },
    ]);
    const { logger } = sinLogs();
    const backupDir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'migr-test-'));

    await ejecutar({ supabase: fake, aplicar: true, lote: 200, backupDir, logger });
    const cifradoTrasPrimeraCorrida = fake._filas[0].credentials_encrypted;

    const segundaCorrida = await ejecutar({ supabase: fake, aplicar: true, lote: 200, backupDir, logger });

    assert.equal(segundaCorrida.enClaro, 0, 'la segunda corrida no debe encontrar nada en claro');
    assert.equal(segundaCorrida.yaCifradas, 1, 'debe detectar la fila como ya cifrada y saltearla');
    assert.equal(segundaCorrida.migradas, 0, 'no debe volver a escribir');
    assert.equal(fake._filas[0].credentials_encrypted, cifradoTrasPrimeraCorrida, 'el valor cifrado no debe cambiar en la segunda corrida');
});

test('aborta SIN escribir nada si el round-trip de una fila no coincide', async () => {
    // encryptionHelper.decrypt() real nunca produce esto con encrypt() real --
    // se simula el caso forzando que decrypt() reciba algo corrupto: se
    // mockea encryptionHelper para esta prueba puntual, reinyectando el
    // módulo real del script con una versión de encryptionHelper rota.
    const path = require('node:path');
    const full = require.resolve(path.join(__dirname, '..', 'utils/encryptionHelper.js'));
    const originalModule = require.cache[full];
    require.cache[full] = {
        id: full, filename: full, loaded: true,
        exports: {
            encrypt: (text) => `cifrado-de-${text}`,
            decrypt: () => 'ESTO-NO-COINCIDE-NUNCA',
        },
    };
    const scriptPath = require.resolve(path.join(__dirname, '..', 'scripts/migrar-credenciales-a-cifrado.js'));
    delete require.cache[scriptPath];
    const { ejecutar: ejecutarConHelperRoto } = require(scriptPath);

    try {
        const fake = buildFakeSupabase([
            { id: 1, instance_id: 'bot_1', credentials_encrypted: '{"token":"en-claro-1"}' },
        ]);
        const { logger } = sinLogs();

        await assert.rejects(
            () => ejecutarConHelperRoto({ supabase: fake, aplicar: true, lote: 200, logger }),
            /no vuelve igual tras cifrar\/descifrar/
        );
        assert.equal(fake._filas[0].credentials_encrypted, '{"token":"en-claro-1"}', 'no debe haber escrito NADA tras el abort');
    } finally {
        // Restaurar el módulo real para no afectar otros tests del archivo/suite.
        if (originalModule) require.cache[full] = originalModule; else delete require.cache[full];
        delete require.cache[scriptPath];
    }
});

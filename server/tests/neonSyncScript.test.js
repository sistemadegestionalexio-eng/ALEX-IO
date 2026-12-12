/**
 * tests/neonSyncScript.test.js — pedido B del dueño (12 dic 2026).
 *
 * scripts/neon-sync.sh es un script bash, no un módulo de Node -- no hay
 * una base de prueba real contra la que correrlo en este sandbox. Esto lo
 * ejercita de punta a punta igual, reemplazando psql/pg_dump/pg_restore/
 * gpg/aws por binarios "stub" (bash) que se escriben en un directorio
 * temporal y se antepone al PATH -- el mismo patrón de "mock" que usa el
 * resto del repo (mockModule), aplicado a binarios externos en vez de
 * módulos de Node.
 *
 * Cubre los 4 comportamientos que pidió el dueño explícitamente:
 *   1. el guard aborta si NEON_URL no apunta a la base esperada
 *   2. el swap no deja la base vacía si la verificación falla (no hay
 *      ALTER DATABASE -- la base viva nunca se toca)
 *   3. --seco no escribe nada (ni en Neon ni en Spaces)
 *   4. --probar-restauracion falla si un count(*) no coincide
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT_PATH = path.join(__dirname, '..', '..', 'scripts', 'neon-sync.sh');

// Corrección del dueño (12 dic 2026): en Windows, "bash" en el PATH puede
// ser el lanzador de WSL (C:\WINDOWS\system32\bash.exe) en vez de un bash
// real -- si no hay ninguna distro de WSL instalada, falla siempre con
// "execvpe(/bin/bash) failed: No such file or directory", lo que rompía
// `npm test` en esa máquina con 4 fallos que no tenían nada que ver con el
// código. Si no hay un bash de verdad disponible, se saltean (en vez de
// fallar) -- en Windows con Git Bash o en Linux/CI corren de verdad.
const BASH_REAL = spawnSync('bash', ['-c', 'true']);
const HAY_BASH = !BASH_REAL.error && BASH_REAL.status === 0;
const prueba = HAY_BASH ? test : test.skip;

function writeStub(dir, name, body) {
    const p = path.join(dir, name);
    fs.writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
    fs.chmodSync(p, 0o755);
}

// Stub genérico de psql: distingue "origen" (Supabase) de "destino" (Neon)
// por el host (-h), que en los fixtures de abajo es siempre src-host vs
// dst-host sin importar a qué base (-d) apunte cada llamada puntual.
const PSQL_STUB = `
echo "psql $*" >> "$STUB_LOG"
host=""; dbname=""; prev=""
for a in "$@"; do
    if [ "$prev" = "-h" ]; then host="$a"; fi
    if [ "$prev" = "-d" ]; then dbname="$a"; fi
    prev="$a"
done
query="\${@: -1}"
case "$query" in
    *current_database*)
        if [ "$host" = "$STUB_SRC_HOST" ]; then echo "\${STUB_CURRENT_DB_SRC:-srcdb}"; else echo "\${STUB_CURRENT_DB_DST:-}"; fi
        ;;
    *"pg_database where datname"*)
        echo "\${STUB_DB_EXISTS:-}"
        ;;
    *string_agg*)
        if [ "$host" = "$STUB_SRC_HOST" ]; then echo "\${STUB_FP_SRC:-0|}"; else echo "\${STUB_FP_DST:-0|}"; fi
        ;;
    *"count(*) from"*)
        if [ "$host" = "$STUB_SRC_HOST" ]; then echo "\${STUB_COUNT_SRC:-0}"; else echo "\${STUB_COUNT_DST:-0}"; fi
        ;;
    *) : ;;
esac
exit 0
`;

const PG_DUMP_STUB = `
echo "pg_dump $*" >> "$STUB_LOG"
for a in "$@"; do
    case "$a" in --file=*) : > "\${a#--file=}" ;; esac
done
exit 0
`;

const PG_RESTORE_STUB = `
echo "pg_restore $*" >> "$STUB_LOG"
exit 0
`;

const GPG_STUB = `
echo "gpg $*" >> "$STUB_LOG"
outfile=""; prev=""
for a in "$@"; do
    if [ "$prev" = "-o" ]; then outfile="$a"; fi
    prev="$a"
done
if [ -n "$outfile" ]; then : > "$outfile"; fi
exit 0
`;

const AWS_STUB = `
echo "aws $*" >> "$STUB_LOG"
case "$*" in
    *head-object*) echo "1024" ;;
    *list-objects-v2*) echo "[]" ;;
esac
exit 0
`;

function makeStubDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-sync-stub-'));
    writeStub(dir, 'psql', PSQL_STUB);
    writeStub(dir, 'pg_dump', PG_DUMP_STUB);
    writeStub(dir, 'pg_restore', PG_RESTORE_STUB);
    writeStub(dir, 'gpg', GPG_STUB);
    writeStub(dir, 'aws', AWS_STUB);
    return dir;
}

const BASE_FIXTURE_ENV = {
    SUPABASE_DB_URL: 'postgres://u:p@src-host:5432/srcdb',
    NEON_URL: 'postgres://u:p@dst-host:5432/alexio_mirror',
    BACKUP_ENCRYPTION_KEY: 'clave-de-prueba',
    DO_SPACES_KEY: 'k',
    DO_SPACES_SECRET: 's',
    DO_SPACES_BUCKET: 'b',
    DO_SPACES_REGION: 'nyc3',
    NEON_MIRROR_DB_NAME: 'alexio_mirror',
    STUB_SRC_HOST: 'src-host',
};

function run(args, envOverrides) {
    const stubDir = makeStubDir();
    const logFile = path.join(stubDir, 'calls.log');
    const env = {
        ...process.env,
        ...BASE_FIXTURE_ENV,
        ...envOverrides,
        PATH: stubDir + ':' + process.env.PATH,
        STUB_LOG: logFile,
    };
    const result = spawnSync('bash', [SCRIPT_PATH, ...args], { env, encoding: 'utf8' });
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    fs.rmSync(stubDir, { recursive: true, force: true });
    return { ...result, log };
}

prueba('guard -- aborta si NEON_URL no apunta a la base mirror esperada (no escribe nada)', () => {
    const r = run([], {
        STUB_CURRENT_DB_DST: 'otra_base_con_datos_reales', // != alexio_mirror
    });
    assert.equal(r.status, 1, `esperaba exit 1, stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stderr, /ABORTADO.*NEON_URL conecta a la base 'otra_base_con_datos_reales'/);
    assert.doesNotMatch(r.log, /CREATE DATABASE/, 'no debería haber creado ninguna base en Neon');
    assert.doesNotMatch(r.log, /pg_restore/, 'no debería haber restaurado nada');
});

prueba('swap atómico -- si la verificación falla, no hay ALTER DATABASE (la base viva no se toca)', () => {
    const r = run([], {
        STUB_CURRENT_DB_DST: 'alexio_mirror', // guard pasa
        STUB_FP_SRC: '3|aaaa',
        STUB_FP_DST: '3|bbbb', // no coincide
    });
    assert.equal(r.status, 1, `esperaba exit 1, stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stdout, /FALLA/);
    assert.match(r.log, /CREATE DATABASE "alexio_mirror_nuevo"/, 'sí debería haber creado la base _nuevo para probar');
    assert.match(r.log, /DROP DATABASE IF EXISTS "alexio_mirror_nuevo"/, 'debería descartar la base _nuevo que no verificó');
    assert.doesNotMatch(r.log, /ALTER DATABASE/, 'nunca debería renombrar -- la base viva queda intacta');
});

prueba('--seco -- no escribe en Neon ni sube nada a Spaces', () => {
    const r = run(['--seco'], {
        STUB_FP_SRC: '5|cccc',
    });
    assert.equal(r.status, 0, `esperaba exit 0, stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stdout, /\[SECO\]/);
    assert.match(r.stdout, /leads -> 5\|cccc/);
    assert.doesNotMatch(r.log, /CREATE DATABASE|ALTER DATABASE|DROP DATABASE/, 'seco no debe tocar Neon');
    assert.doesNotMatch(r.log, /aws/i, 'seco no debe llamar a aws (Spaces)');
});

prueba('sync real -- si todo verifica, hace el swap atómico y sube el backup', () => {
    const r = run([], {
        STUB_CURRENT_DB_DST: 'alexio_mirror', // guard pasa
        STUB_FP_SRC: '7|mismo-hash',
        STUB_FP_DST: '7|mismo-hash', // coincide
    });
    assert.equal(r.status, 0, `esperaba exit 0, stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.log, /CREATE DATABASE "alexio_mirror_nuevo"/);
    assert.match(r.log, /pg_restore.*alexio_mirror_nuevo/);
    assert.match(r.log, /ALTER DATABASE "alexio_mirror_nuevo" RENAME TO "alexio_mirror"/, 'el swap sí debe pasar cuando verifica OK');
    assert.match(r.log, /aws.*s3 cp/);
    assert.match(r.stdout, /Swap OK/);
});

prueba('--probar-restauracion -- falla si un count(*) no coincide contra Supabase', () => {
    const stubDir = makeStubDir();
    const fakeEncrypted = path.join(stubDir, 'fake.dump.gpg');
    fs.writeFileSync(fakeEncrypted, 'contenido-falso');
    const r = run(['--probar-restauracion', fakeEncrypted], {
        STUB_COUNT_SRC: '42',
        STUB_COUNT_DST: '41', // una fila de menos tras restaurar
    });
    fs.rmSync(stubDir, { recursive: true, force: true });
    assert.equal(r.status, 1, `esperaba exit 1, stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
    assert.match(r.stdout, /FALLA.*supabase=42 restaurado=41/);
});

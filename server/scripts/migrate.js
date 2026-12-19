#!/usr/bin/env node
/*
 * Runner de migraciones SQL para ALEX IO (registro A17).
 *
 * Problema que resuelve: server/sql/*.sql se aplicaba a mano en el editor
 * de Supabase, sin registro de qué corrio, sin orden garantizado, y con
 * numeros de migracion duplicados entre ramas (ver `status` mas abajo).
 *
 * Comandos:
 *   node server/scripts/migrate.js status              - solo lectura
 *   node server/scripts/migrate.js baseline             - dry-run
 *   node server/scripts/migrate.js baseline --apply      - sella como "ya aplicados" todos los .sql existentes hoy, sin ejecutarlos
 *   node server/scripts/migrate.js apply                 - dry-run: lista que correria
 *   node server/scripts/migrate.js apply --apply         - ejecuta de verdad los pendientes, en orden, uno por transaccion
 *
 * Conexion: via el pooler de sesion de Supabase (la conexion directa es
 * IPv6-only y no es alcanzable desde esta red) - mismas credenciales que
 * server/.env.supabase-mgmt usa para otras tareas de este proyecto.
 */

require('dotenv').config({ path: require('path').join(__dirname, '../.env.supabase-mgmt') });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const SQL_DIR = path.join(__dirname, '../sql');
const NUMBERED_RE = /^(\d+)_.+\.sql$/;

function getConnectionConfig() {
  const projectRef = process.env.SUPABASE_PROJECT_REF;
  const password = process.env.SUPABASE_DB_PASSWORD;
  if (!projectRef || !password) {
    throw new Error('Faltan SUPABASE_PROJECT_REF o SUPABASE_DB_PASSWORD en server/.env.supabase-mgmt');
  }
  return {
    host: 'aws-1-us-east-1.pooler.supabase.com',
    port: 5432,
    user: `postgres.${projectRef}`,
    password,
    database: 'postgres',
    ssl: { rejectUnauthorized: false },
  };
}

function listSqlFiles() {
  return fs.readdirSync(SQL_DIR).filter((f) => f.endsWith('.sql'));
}

function checksum(filePath) {
  const content = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(content).digest('hex');
}

function groupNumbered(files) {
  const byNumber = new Map();
  for (const f of files) {
    const m = f.match(NUMBERED_RE);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (!byNumber.has(n)) byNumber.set(n, []);
    byNumber.get(n).push(f);
  }
  return byNumber;
}

async function ensureTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      number INTEGER,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_schema_migrations_number ON schema_migrations (number);
  `);
}

async function getAppliedFilenames(client) {
  const { rows } = await client.query('SELECT filename FROM schema_migrations');
  return new Set(rows.map((r) => r.filename));
}

async function cmdStatus(client) {
  await ensureTable(client);
  const files = listSqlFiles();
  const applied = await getAppliedFilenames(client);
  const numbered = groupNumbered(files);

  const dupes = [...numbered.entries()].filter(([, fs_]) => fs_.length > 1);
  if (dupes.length) {
    console.log(`⚠️  ${dupes.length} numero(s) de migracion usados por mas de un archivo (deuda historica, no bloquea):`);
    for (const [n, fs_] of dupes.sort((a, b) => a[0] - b[0])) {
      console.log(`   ${n}: ${fs_.join(', ')}`);
    }
    console.log('');
  }

  const pendingNumbered = files
    .filter((f) => NUMBERED_RE.test(f) && !applied.has(f))
    .sort((a, b) => parseInt(a) - parseInt(b));
  const nonNumbered = files.filter((f) => !NUMBERED_RE.test(f));
  const maxNumber = Math.max(0, ...[...numbered.keys()]);

  console.log(`Total archivos .sql: ${files.length} (${files.length - nonNumbered.length} numerados, ${nonNumbered.length} legacy sin numero)`);
  console.log(`Ya registrados en schema_migrations: ${applied.size}`);
  console.log(`Pendientes de aplicar (numerados, no registrados): ${pendingNumbered.length}`);
  if (pendingNumbered.length) {
    for (const f of pendingNumbered) console.log(`   - ${f}`);
  }
  console.log(`Proximo numero libre sugerido: ${maxNumber + 1}`);
  return { pendingNumbered, applied };
}

async function cmdBaseline(client, apply) {
  await ensureTable(client);
  const files = listSqlFiles();
  const applied = await getAppliedFilenames(client);
  const toBaseline = files.filter((f) => !applied.has(f));

  console.log(`${apply ? 'Sellando' : '[dry-run] Sellaria'} ${toBaseline.length} archivo(s) como "ya aplicados" (no se ejecuta su SQL, se asume que ya estan en produccion):`);
  for (const f of toBaseline) console.log(`   - ${f}`);

  if (!apply) {
    console.log('\nNada escrito. Correr con --apply para confirmar.');
    return;
  }

  for (const f of toBaseline) {
    const m = f.match(NUMBERED_RE);
    const number = m ? parseInt(m[1], 10) : null;
    const sum = checksum(path.join(SQL_DIR, f));
    await client.query(
      'INSERT INTO schema_migrations (filename, number, checksum) VALUES ($1, $2, $3) ON CONFLICT (filename) DO NOTHING',
      [f, number, sum]
    );
  }
  console.log(`\n✅ Baseline sellado: ${toBaseline.length} archivo(s) registrados.`);
}

async function cmdApply(client, apply) {
  const { pendingNumbered } = await cmdStatus(client);
  if (!pendingNumbered.length) {
    console.log('\nNo hay migraciones pendientes.');
    return;
  }

  const numbered = groupNumbered(pendingNumbered);
  const ambiguous = [...numbered.entries()].filter(([, fs_]) => fs_.length > 1);
  if (ambiguous.length) {
    console.log('\n❌ Abortando: hay numeros duplicados ENTRE LOS PENDIENTES (orden ambiguo). Resolver a mano antes de aplicar:');
    for (const [n, fs_] of ambiguous) console.log(`   ${n}: ${fs_.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n${apply ? 'Aplicando' : '[dry-run] Aplicaria'} ${pendingNumbered.length} migracion(es) en orden:`);
  for (const f of pendingNumbered) console.log(`   - ${f}`);

  if (!apply) {
    console.log('\nNada ejecutado. Correr con --apply para confirmar.');
    return;
  }

  for (const f of pendingNumbered) {
    const filePath = path.join(SQL_DIR, f);
    const sql = fs.readFileSync(filePath, 'utf8');
    const sum = checksum(filePath);
    console.log(`\n→ ${f}`);
    try {
      await client.query('BEGIN');
      await client.query(sql);
      const m = f.match(NUMBERED_RE);
      await client.query(
        'INSERT INTO schema_migrations (filename, number, checksum) VALUES ($1, $2, $3)',
        [f, m ? parseInt(m[1], 10) : null, sum]
      );
      await client.query('COMMIT');
      console.log(`  ✅ aplicado y registrado`);
    } catch (err) {
      await client.query('ROLLBACK');
      console.log(`  ❌ fallo, se hizo rollback: ${err.message}`);
      console.log('\nDeteniendo -- no se siguen aplicando los restantes hasta resolver esto.');
      process.exitCode = 1;
      return;
    }
  }
  console.log('\n✅ Todas las migraciones pendientes se aplicaron.');
}

async function main() {
  const [, , command, flag] = process.argv;
  const apply = flag === '--apply';

  if (!['status', 'baseline', 'apply'].includes(command)) {
    console.log('Uso: node server/scripts/migrate.js <status|baseline|apply> [--apply]');
    process.exitCode = 1;
    return;
  }

  const client = new Client(getConnectionConfig());
  await client.connect();
  try {
    if (command === 'status') await cmdStatus(client);
    else if (command === 'baseline') await cmdBaseline(client, apply);
    else if (command === 'apply') await cmdApply(client, apply);
  } finally {
    await client.end();
  }
}

module.exports = { listSqlFiles, checksum, groupNumbered, NUMBERED_RE };

if (require.main === module) {
  main().catch((err) => {
    console.error('Error:', err.message);
    process.exitCode = 1;
  });
}

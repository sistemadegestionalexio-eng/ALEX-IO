/**
 * tests/migrate.test.js — 18 dic 2026.
 *
 * Cubre la lógica pura de scripts/migrate.js (registro A17): detección
 * de números de migración duplicados y checksum de archivos, sin tocar
 * la conexión real a Supabase.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { checksum, groupNumbered, NUMBERED_RE } = require('../scripts/migrate');

test('groupNumbered agrupa archivos por numero y detecta duplicados', () => {
  const files = [
    '01_FOO.sql',
    '02_BAR.sql',
    '02_BAZ.sql',
    'legacy_no_number.sql',
  ];
  const grouped = groupNumbered(files);
  assert.equal(grouped.get(1).length, 1);
  assert.equal(grouped.get(2).length, 2);
  assert.deepEqual(grouped.get(2).sort(), ['02_BAR.sql', '02_BAZ.sql']);
  assert.equal(grouped.has(undefined), false);
});

test('NUMBERED_RE solo matchea archivos con prefijo numerico', () => {
  assert.equal(NUMBERED_RE.test('90_SCHEMA_MIGRATIONS.sql'), true);
  assert.equal(NUMBERED_RE.test('white_label_schema.sql'), false);
  assert.equal(NUMBERED_RE.test('AddCareerFields.sql'), false);
});

test('checksum es determinista y distingue contenido distinto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrate-test-'));
  const fileA = path.join(dir, 'a.sql');
  const fileB = path.join(dir, 'b.sql');
  fs.writeFileSync(fileA, 'CREATE TABLE foo (id INT);');
  fs.writeFileSync(fileB, 'CREATE TABLE bar (id INT);');

  const sumA1 = checksum(fileA);
  const sumA2 = checksum(fileA);
  const sumB = checksum(fileB);

  assert.equal(sumA1, sumA2);
  assert.notEqual(sumA1, sumB);

  fs.rmSync(dir, { recursive: true, force: true });
});

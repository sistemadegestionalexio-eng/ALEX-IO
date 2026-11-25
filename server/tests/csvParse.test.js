/**
 * tests/csvParse.test.js -- parser de CSV mínimo para la carga masiva
 * de alumnos (ver utils/csvParse.js).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv, parseCsvLine } = require('../utils/csvParse');

test('parseCsvLine -- separa por comas', () => {
    assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']);
});

test('parseCsvLine -- campo entre comillas con coma adentro no se corta', () => {
    assert.deepEqual(parseCsvLine('"Ruiz, Martina",+5491100000001'), ['Ruiz, Martina', '+5491100000001']);
});

test('parseCsvLine -- comillas escapadas ("") dentro de un campo entre comillas', () => {
    assert.deepEqual(parseCsvLine('"Curso ""Avanzado""",x'), ['Curso "Avanzado"', 'x']);
});

test('parseCsv -- cabecera + filas, con espacios recortados', () => {
    const csv = 'name,phone,course_name,expires_at\n Martina , +5491100000001 ,Habilitación,2027-03-15\n';
    const rows = parseCsv(csv);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { name: 'Martina', phone: '+5491100000001', course_name: 'Habilitación', expires_at: '2027-03-15' });
});

test('parseCsv -- líneas vacías se ignoran', () => {
    const csv = 'name,phone\n\nAna,+5491100000002\n\n';
    const rows = parseCsv(csv);
    assert.equal(rows.length, 1);
});

test('parseCsv -- archivo vacío tira', () => {
    assert.throws(() => parseCsv(''), /vacío/);
});

test('parseCsv -- fila faltante en una columna queda string vacío, no undefined', () => {
    const csv = 'name,phone,email\nAna,+5491100000003\n';
    const rows = parseCsv(csv);
    assert.equal(rows[0].email, '');
});

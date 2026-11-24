/**
 * Validación de la carga masiva de alumnos.
 *
 * Lo que se prueba acá es la regla del lote: una fila mala no aborta el resto.
 * Si el cliente sube 200 alumnos y una tiene el teléfono vacío, se cargan 199
 * y se reporta esa. Eso es lo que evita que "subí el listado" sea un misterio.
 */
const test = require('node:test');
const assert = require('node:assert');
const {
    MAX_FILAS,
    normalizarTelefono,
    normalizarFecha,
    validarFila,
    prepararLote,
    enTrozos,
} = require('../utils/courseEnrolleeBulk');

const HOY = new Date('2026-11-24T12:00:00Z');

const FILA_OK = {
    name: 'Martina Ruiz',
    phone: '+54 9 11 5555-1234',
    email: 'Martina@Example.COM',
    course_name: 'Habilitación',
    expires_at: '2027-03-15',
};

test('normaliza el teléfono a dígitos con + inicial', () => {
    assert.strictEqual(normalizarTelefono('+54 9 11 5555-1234'), '+5491155551234');
    assert.strictEqual(normalizarTelefono('5491155551234'), '5491155551234');
    assert.strictEqual(normalizarTelefono('123'), '', 'menos de 8 dígitos no sirve');
    assert.strictEqual(normalizarTelefono(''), '');
    assert.strictEqual(normalizarTelefono(null), '');
});

test('normaliza la fecha a YYYY-MM-DD', () => {
    assert.strictEqual(normalizarFecha('2027-03-15'), '2027-03-15');
    assert.strictEqual(normalizarFecha('2027-03-15T18:00:00Z'), '2027-03-15');
    assert.strictEqual(normalizarFecha('no es fecha'), null);
    assert.strictEqual(normalizarFecha(null), null);
});

test('una fila completa es válida y sale normalizada', () => {
    const r = validarFila(FILA_OK, HOY);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.value.phone, '+5491155551234');
    assert.strictEqual(r.value.email, 'martina@example.com', 'email en minúsculas');
    assert.strictEqual(r.value.expires_at, '2027-03-15');
});

test('el email es opcional', () => {
    const r = validarFila({ ...FILA_OK, email: '' }, HOY);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.value.email, null);
});

test('cada campo faltante da un motivo concreto, no "error"', () => {
    assert.match(validarFila({ ...FILA_OK, name: '' }, HOY).reason, /name/);
    assert.match(validarFila({ ...FILA_OK, phone: '123' }, HOY).reason, /phone/);
    assert.match(validarFila({ ...FILA_OK, course_name: '' }, HOY).reason, /course_name/);
    assert.match(validarFila({ ...FILA_OK, expires_at: 'nada' }, HOY).reason, /expires_at/);
    assert.match(validarFila({ ...FILA_OK, email: 'malo' }, HOY).reason, /email/);
});

test('un curso ya vencido se rechaza: no genera recordatorios', () => {
    const r = validarFila({ ...FILA_OK, expires_at: '2026-01-01' }, HOY);
    assert.strictEqual(r.ok, false);
    assert.match(r.reason, /ya pasó/);
});

test('un lote de 3 con 1 mala devuelve 2 válidas y 1 failed', () => {
    const { validas, resultados } = prepararLote([
        FILA_OK,
        { ...FILA_OK, name: '' },
        { ...FILA_OK, phone: '+5491100000000' },
    ], HOY);

    assert.strictEqual(validas.length, 2);
    assert.strictEqual(resultados.filter(r => r.status === 'failed').length, 1);
    assert.strictEqual(resultados[1].status, 'failed');
    assert.strictEqual(resultados[0].line, 0);
    assert.strictEqual(resultados[2].line, 2);
});

test('el duplicado dentro del lote se saltea, no se inserta dos veces', () => {
    const { validas, resultados } = prepararLote([FILA_OK, { ...FILA_OK }], HOY);
    assert.strictEqual(validas.length, 1);
    assert.strictEqual(resultados[1].status, 'skipped');
    assert.match(resultados[1].reason, /duplicado/);
});

test('mismo teléfono con OTRO curso no es duplicado', () => {
    const { validas } = prepararLote([FILA_OK, { ...FILA_OK, course_name: 'Otro curso' }], HOY);
    assert.strictEqual(validas.length, 2);
});

test('lote vacío, no array, o pasado de tope se rechaza con error', () => {
    assert.match(prepararLote([], HOY).error, /vacío/);
    assert.match(prepararLote('nada', HOY).error, /array/);
    const enorme = new Array(MAX_FILAS + 1).fill(FILA_OK);
    assert.match(prepararLote(enorme, HOY).error, new RegExp(String(MAX_FILAS)));
});

test('enTrozos parte en bloques del tamaño pedido', () => {
    assert.deepStrictEqual(enTrozos([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepStrictEqual(enTrozos([], 100), []);
});

/**
 * tests/leadProcessorOwnName.test.js — 2 dic 2026.
 *
 * isBotsOwnName() es la barrera determinística agregada a leadProcessor.js
 * después de que el dueño reportó en producción real leads guardados con
 * el nombre de su PROPIO negocio ("Kardagar") en vez del nombre del
 * cliente -- causado por el bot auto-presentándose con el nombre del
 * negocio en el historial, que gpt-4o-mini a veces confundía con el
 * nombre del cliente. Esta función es la segunda barrera (la primera es
 * la instrucción en el prompt), no depende de la IA haber obedecido.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { isBotsOwnName } = require('../services/leadProcessor');

test('coincide exacto (mismo caso) -> true', () => {
    assert.equal(isBotsOwnName('Kardagar', ['Kardagar']), true);
});

test('coincide ignorando mayúsculas/espacios -> true', () => {
    assert.equal(isBotsOwnName('  kardagar  ', ['Kardagar']), true);
});

test('nombre real del cliente, distinto al del negocio -> false', () => {
    assert.equal(isBotsOwnName('Juan Pérez', ['Kardagar', 'Kardagar SRL']), false);
});

test('"desconocido" (el default cuando la IA no encontró nombre) no matchea contra el nombre real del negocio', () => {
    assert.equal(isBotsOwnName('desconocido', ['Kardagar']), false);
});

test('sin ownNames configurados -> siempre false, no rompe', () => {
    assert.equal(isBotsOwnName('Kardagar', []), false);
    assert.equal(isBotsOwnName('Kardagar', undefined), false);
    assert.equal(isBotsOwnName('Kardagar', null), false);
});

test('candidateName vacío/null -> false', () => {
    assert.equal(isBotsOwnName('', ['Kardagar']), false);
    assert.equal(isBotsOwnName(null, ['Kardagar']), false);
    assert.equal(isBotsOwnName(undefined, ['Kardagar']), false);
});

test('coincide con el company_name aunque no con el bot_name', () => {
    assert.equal(isBotsOwnName('Kardagar SRL', ['Asistente Virtual', 'Kardagar SRL']), true);
});

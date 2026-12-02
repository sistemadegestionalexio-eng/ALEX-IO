/**
 * tests/crmLabelsService.test.js — 2 dic 2026.
 *
 * mergeLabels() es el núcleo de la feature de etiquetas configurables
 * (ver crmLabelsService.js) -- pedido explícito del dueño de que los
 * nombres de columna/canal no vengan fijos. Estos tests cubren la
 * garantía central: un override parcial nunca pisa las claves que no
 * vinieron, y valores inválidos (vacíos, no-string) se ignoran en vez
 * de corromper el default.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeLabels, DEFAULT_COLUMN_LABELS, DEFAULT_CHANNEL_LABELS } = require('../services/crmLabelsService');

test('sin overrides -> devuelve los defaults tal cual', () => {
    assert.deepEqual(mergeLabels(DEFAULT_COLUMN_LABELS, null), DEFAULT_COLUMN_LABELS);
    assert.deepEqual(mergeLabels(DEFAULT_COLUMN_LABELS, undefined), DEFAULT_COLUMN_LABELS);
    assert.deepEqual(mergeLabels(DEFAULT_COLUMN_LABELS, {}), DEFAULT_COLUMN_LABELS);
});

test('override parcial -- solo pisa la clave que vino, el resto queda en default', () => {
    const merged = mergeLabels(DEFAULT_COLUMN_LABELS, { new: 'Recién llegados' });
    assert.equal(merged.new, 'Recién llegados');
    assert.equal(merged.qualified, DEFAULT_COLUMN_LABELS.qualified);
    assert.equal(merged.converted, DEFAULT_COLUMN_LABELS.converted);
});

test('string vacío o solo espacios -- no pisa el default', () => {
    const merged = mergeLabels(DEFAULT_COLUMN_LABELS, { new: '', qualified: '   ' });
    assert.equal(merged.new, DEFAULT_COLUMN_LABELS.new);
    assert.equal(merged.qualified, DEFAULT_COLUMN_LABELS.qualified);
});

test('valores no-string (número, objeto, null) -- se ignoran', () => {
    const merged = mergeLabels(DEFAULT_COLUMN_LABELS, { new: 123, qualified: { x: 1 }, lost: null });
    assert.equal(merged.new, DEFAULT_COLUMN_LABELS.new);
    assert.equal(merged.qualified, DEFAULT_COLUMN_LABELS.qualified);
    assert.equal(merged.lost, DEFAULT_COLUMN_LABELS.lost);
});

test('clave que no existe en los defaults -- se ignora, no se filtra', () => {
    const merged = mergeLabels(DEFAULT_COLUMN_LABELS, { no_es_una_columna_real: 'texto' });
    assert.equal(merged.no_es_una_columna_real, undefined);
    assert.deepEqual(merged, DEFAULT_COLUMN_LABELS);
});

test('recorta a 40 caracteres y aplica trim', () => {
    const merged = mergeLabels(DEFAULT_COLUMN_LABELS, { new: '  ' + 'A'.repeat(60) + '  ' });
    assert.equal(merged.new.length, 40);
    assert.equal(merged.new, 'A'.repeat(40));
});

test('canales -- mismo comportamiento con DEFAULT_CHANNEL_LABELS', () => {
    const merged = mergeLabels(DEFAULT_CHANNEL_LABELS, { dialer: 'Llamada saliente' });
    assert.equal(merged.dialer, 'Llamada saliente');
    assert.equal(merged.whatsapp, DEFAULT_CHANNEL_LABELS.whatsapp);
});

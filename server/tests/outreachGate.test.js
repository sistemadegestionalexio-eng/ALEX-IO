/**
 * tests/outreachGate.test.js -- Fase 2 del plan de integración de Harvey
 * (ver server/utils/outreachGate.js para el detalle completo).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkOutreachMessage } = require('../utils/outreachGate');

test('checkOutreachMessage -- mensaje limpio pasa sin violaciones', () => {
    const { ok, violations } = checkOutreachMessage('Hola Juan, te escribo de Alex IO.');
    assert.equal(ok, true);
    assert.deepEqual(violations, []);
});

test('checkOutreachMessage -- detecta variable de plantilla sin reemplazar', () => {
    const { ok, violations } = checkOutreachMessage('Hola {nombre}, ¿cómo estás?');
    assert.equal(ok, false);
    assert.equal(violations[0].type, 'unrendered_variable');
});

test('checkOutreachMessage -- detecta variable estilo {{algo}} también', () => {
    const { ok, violations } = checkOutreachMessage('Hola {{nombre}}, bienvenido.');
    assert.equal(ok, false);
    assert.equal(violations[0].type, 'unrendered_variable');
});

test('checkOutreachMessage -- detecta frase prohibida, case-insensitive', () => {
    const { ok, violations } = checkOutreachMessage('Oferta GARANTIZADA al 100%', {
        forbiddenPhrases: ['garantizada'],
    });
    assert.equal(ok, false);
    assert.equal(violations[0].type, 'forbidden_phrase');
});

test('checkOutreachMessage -- link a dominio propio pasa, link ajeno se marca', () => {
    const { ok, violations } = checkOutreachMessage('Mirá https://alexio.online/demo y https://otrosaas.com', {
        allowedDomains: ['alexio.online'],
    });
    assert.equal(ok, false);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].type, 'foreign_domain_link');
    assert.match(violations[0].detail, /otrosaas\.com/);
});

test('checkOutreachMessage -- subdominio del dominio permitido no se marca', () => {
    const { ok } = checkOutreachMessage('Mirá https://app.alexio.online/demo', {
        allowedDomains: ['alexio.online'],
    });
    assert.equal(ok, true);
});

test('checkOutreachMessage -- sin allowedDomains no restringe links', () => {
    const { ok } = checkOutreachMessage('Mirá https://cualquier-cosa.com');
    assert.equal(ok, true);
});

test('checkOutreachMessage -- mensaje vacío falla', () => {
    const { ok, violations } = checkOutreachMessage('   ');
    assert.equal(ok, false);
    assert.equal(violations[0].type, 'empty_message');
});

test('checkOutreachMessage -- respeta maxLength configurable', () => {
    const { ok, violations } = checkOutreachMessage('x'.repeat(50), { maxLength: 20 });
    assert.equal(ok, false);
    assert.equal(violations[0].type, 'too_long');
});

test('checkOutreachMessage -- url malformada se marca, no revienta', () => {
    const { ok, violations } = checkOutreachMessage('link roto: https://[bad');
    assert.equal(ok, false);
    assert.equal(violations[0].type, 'invalid_url');
});

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { stripContactRequest } = require('../services/contactRequestGuard');

describe('services/contactRequestGuard', () => {
    test('saca la oración que pide el número de teléfono', () => {
        const result = stripContactRequest('¡Buenísimo! Pasame tu número de teléfono para que te contacte un asesor.');
        assert.equal(result.stripped, true);
        assert.ok(!/n[uú]mero de tel[ée]fono/i.test(result.text));
        assert.ok(result.text.includes('¡Buenísimo!'));
    });

    test('saca la oración que pide el correo', () => {
        const result = stripContactRequest('Dejame tu correo y te mando la cotización. ¿Alguna otra duda?');
        assert.equal(result.stripped, true);
        assert.ok(!/correo/i.test(result.text));
        assert.ok(result.text.includes('¿Alguna otra duda?'));
    });

    test('no dispara con una mención inocua de "número" que no es un pedido de contacto', () => {
        const result = stripContactRequest('Tu número de pedido es el 4521, llega en 3 días.');
        assert.equal(result.stripped, false);
        assert.equal(result.text, 'Tu número de pedido es el 4521, llega en 3 días.');
    });

    test('no dispara con una respuesta de ventas normal', () => {
        const result = stripContactRequest('El plan premium cuesta $29.990 por mes e incluye soporte prioritario.');
        assert.equal(result.stripped, false);
    });

    test('si la respuesta entera era el pedido de contacto, usa un fallback seguro en vez de dejar vacío', () => {
        const result = stripContactRequest('¿Me compartís tu correo?');
        assert.equal(result.stripped, true);
        assert.ok(result.text.length > 0);
        assert.ok(!/correo/i.test(result.text));
    });

    test('mensaje vacío no rompe nada', () => {
        const result = stripContactRequest('');
        assert.equal(result.stripped, false);
        assert.equal(result.text, '');
    });
});

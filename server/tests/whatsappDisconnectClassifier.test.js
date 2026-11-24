/**
 * tests/whatsappDisconnectClassifier.test.js — BB2 (18 nov 2026).
 *
 * Criterio de aceptación (no estaba escrito en el registro, se define
 * acá): un cierre de conexión con código 440 nunca debe clasificar como
 * fatal ni como logout -- debe reintentar con backoff, sin borrar
 * credenciales ni pedir un QR nuevo. Los códigos verdaderamente fatales
 * (403/405/406/409/410) y el logout real (401) no cambian su
 * comportamiento.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { classifyDisconnect, FATAL_CODES } = require('../services/whatsapp/disconnectClassifier');

const LOGGED_OUT = 401; // DisconnectReason.loggedOut real de Baileys

describe('BB2: clasificación de disconnect de Baileys', () => {
    test('440 (conflicto de sesión) NO es fatal, NO es logout, SÍ reintenta', () => {
        const result = classifyDisconnect(440, LOGGED_OUT);
        assert.equal(result.isFatal, false);
        assert.equal(result.isLoggedOut, false);
        assert.equal(result.isConflict, true);
        assert.equal(result.shouldReconnect, true);
    });

    test('440 ya no está en FATAL_CODES', () => {
        assert.equal(FATAL_CODES.includes(440), false);
    });

    for (const code of [403, 405, 406, 409, 410]) {
        test(`${code} sigue siendo fatal (sin cambios) -- no reintenta`, () => {
            const result = classifyDisconnect(code, LOGGED_OUT);
            assert.equal(result.isFatal, true);
            assert.equal(result.shouldReconnect, false);
        });
    }

    test('401 (logout real) sigue siendo logout -- no reintenta', () => {
        const result = classifyDisconnect(401, LOGGED_OUT);
        assert.equal(result.isLoggedOut, true);
        assert.equal(result.isFatal, false);
        assert.equal(result.shouldReconnect, false);
    });

    test('un código transitorio cualquiera (ej. 408, timeout) reintenta como siempre', () => {
        const result = classifyDisconnect(408, LOGGED_OUT);
        assert.equal(result.isFatal, false);
        assert.equal(result.isLoggedOut, false);
        assert.equal(result.isConflict, false);
        assert.equal(result.shouldReconnect, true);
    });
});

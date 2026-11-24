/**
 * Cifrado del estado de autenticación de WhatsApp.
 *
 * Lo que se prueba, y por qué importa cada uno:
 * - ida y vuelta exacta (si cambia un byte, la sesión de WhatsApp deja de conectar);
 * - fila VIEJA (objeto) se sigue leyendo: la migración es gradual, no de golpe;
 * - un byte alterado o la clave equivocada FALLAN: es GCM, no un XOR;
 * - sin clave, el módulo es inerte y NO cambia el comportamiento actual.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');

const {
    isEnabled,
    isEncrypted,
    encryptState,
    decryptState,
    unwrap,
    _resetCache,
} = require('../utils/authStateCrypto');

const CLAVE = crypto.randomBytes(32).toString('base64');

function conClave(valor = CLAVE) {
    if (valor === null) delete process.env.AUTH_STATE_KEY;
    else process.env.AUTH_STATE_KEY = valor;
    _resetCache();
}

const CREDS = {
    noiseKey: { private: 'abc', public: 'def' },
    signedIdentityKey: { private: 'ghi', public: 'jkl' },
    registrationId: 1234,
    me: { id: '5491100000000:1@s.whatsapp.net' },
};

test('sin clave el módulo es inerte y no toca nada', () => {
    conClave(null);
    assert.strictEqual(isEnabled(), false);
    assert.deepStrictEqual(encryptState(CREDS), CREDS);
    assert.deepStrictEqual(unwrap(CREDS), CREDS);
});

test('con clave, ida y vuelta exacta', () => {
    conClave();
    const cifrado = encryptState(CREDS);
    assert.ok(isEncrypted(cifrado));
    assert.deepStrictEqual(decryptState(cifrado), CREDS);
});

test('el formato es v1:iv:tag:ct en base64', () => {
    conClave();
    const partes = encryptState(CREDS).split(':');
    assert.strictEqual(partes.length, 4);
    assert.strictEqual(partes[0], 'v1');
    assert.ok(Buffer.from(partes[1], 'base64').length === 12, 'iv de 12 bytes');
    assert.ok(Buffer.from(partes[2], 'base64').length === 16, 'tag de 16 bytes');
});

test('dos cifrados del mismo objeto son distintos (iv aleatorio)', () => {
    conClave();
    assert.notStrictEqual(encryptState(CREDS), encryptState(CREDS));
});

test('una fila vieja (objeto) se devuelve tal cual', () => {
    conClave();
    assert.deepStrictEqual(unwrap(CREDS), CREDS);
    assert.strictEqual(isEncrypted(CREDS), false);
});

test('las filas viejas y las cifradas conviven', () => {
    conClave();
    const mezcla = [CREDS, decryptState(encryptState({ a: 1 })), { b: 2 }];
    assert.deepStrictEqual(unwrap(mezcla[0]), CREDS);
    assert.deepStrictEqual(unwrap(mezcla[1]), { a: 1 });
    assert.deepStrictEqual(unwrap(mezcla[2]), { b: 2 });
});

test('un byte alterado falla el tag GCM', () => {
    conClave();
    const [v, iv, tag, ct] = encryptState(CREDS).split(':');
    const bytes = Buffer.from(ct, 'base64');
    bytes[0] = bytes[0] ^ 0xff;               // un solo byte distinto
    const alterado = [v, iv, tag, bytes.toString('base64')].join(':');
    assert.throws(() => decryptState(alterado));
});

test('la clave equivocada falla', () => {
    conClave();
    const cifrado = encryptState(CREDS);
    conClave(crypto.randomBytes(32).toString('base64'));
    assert.throws(() => decryptState(cifrado));
});

test('estado cifrado sin clave falla en vez de devolver basura', () => {
    conClave();
    const cifrado = encryptState(CREDS);
    conClave(null);
    assert.throws(() => decryptState(cifrado), /AUTH_STATE_KEY ausente/);
});

test('una clave que no mide 32 bytes falla al usarla', () => {
    conClave(Buffer.from('corta').toString('base64'));
    assert.throws(() => encryptState(CREDS), /32 bytes/);
});

test('un formato desconocido falla', () => {
    conClave();
    assert.throws(() => decryptState('v9:a:b:c'));
    assert.throws(() => decryptState('cualquier cosa'));
});

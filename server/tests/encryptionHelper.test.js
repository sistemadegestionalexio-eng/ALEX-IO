/**
 * tests/encryptionHelper.test.js -- ítem 1 de docs/PENDIENTES-ALEXIO.md.
 *
 * `creds` es SIEMPRE un objeto en el código real (connectorDiagnostics.js:520,
 * ghlOAuth.js:108, leadsAndBroadcast.js:76 -- los 3 hacen
 * `JSON.parse(decrypt(session.credentials_encrypted))`), nunca un string.
 * No había ningún test que lo dejara fijo: si alguien cambia el cifrado por
 * uno que devuelva otra cosa (ej. un Buffer, o un string que no sea JSON
 * válido), el error aparecía recién en producción con una sesión real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { encrypt, decrypt } = require('../utils/encryptionHelper');

test('encrypt/decrypt + JSON.parse -- el mismo camino que usa el código real, da un OBJETO con las claves intactas', () => {
    const credsOriginales = {
        apiKey: 'abc123',
        accessToken: 'tok_xyz',
        meta: { pageId: '999', nested: ['a', 'b'] },
    };

    // Mismo camino exacto que connectorDiagnostics.js/ghlOAuth.js/leadsAndBroadcast.js:
    const credentialsEncrypted = encrypt(JSON.stringify(credsOriginales));
    const creds = JSON.parse(decrypt(credentialsEncrypted));

    assert.equal(typeof creds, 'object', 'creds debe ser un objeto, no un string');
    assert.ok(creds !== null, 'creds no debe ser null');
    assert.equal(creds.apiKey, 'abc123');
    assert.equal(creds.accessToken, 'tok_xyz');
    assert.deepEqual(creds.meta, { pageId: '999', nested: ['a', 'b'] }, 'estructuras anidadas deben sobrevivir el round-trip');
});

test('encrypt() produce el formato real iv:authTag:cifrado (3 segmentos hex)', () => {
    const encrypted = encrypt(JSON.stringify({ a: 1 }));
    const partes = encrypted.split(':');
    assert.equal(partes.length, 3, 'formato esperado: iv:authTag:cifrado');
    assert.ok(partes.every((p) => /^[0-9a-f]+$/i.test(p)), 'los 3 segmentos deben ser hex puro');
});

test('decrypt() de un valor no-cifrado (texto plano, sin el formato real) lo devuelve tal cual, no explota', () => {
    const textoPlano = JSON.stringify({ apiKey: 'sin-cifrar-todavia' });
    const resultado = decrypt(textoPlano);
    // JSON.stringify produce un solo ':' (entre clave y valor) -- cae en la
    // rama de "2 partes, formato CBC viejo" de decrypt() y hace passthrough
    // sin tocar el valor (ver encryptionHelper.js). Mismo resultado final
    // (no explota, no modifica el string) por el motivo real, no el que
    // decía el comentario anterior.
    assert.equal(resultado, textoPlano);
    assert.deepEqual(JSON.parse(resultado), { apiKey: 'sin-cifrar-todavia' });
});

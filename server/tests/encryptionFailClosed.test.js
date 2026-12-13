/**
 * P0: el cifrado de credenciales deja de fallar en silencio.
 *
 * Antes: si `encrypt` fallaba, devolvía el secreto EN CLARO; si `decrypt`
 * fallaba, devolvía el cifrado como si fuera el token. Las dos cosas parecían
 * normales para el llamador y el problema aparecía lejos, o nunca.
 *
 * Ahora: las dos tiran. El texto que no está cifrado (sin ':') se sigue
 * devolviendo tal cual, porque eso es "legacy", no "falló el descifrado".
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const RUTA = require.resolve('../utils/encryptionHelper.js');

function cargarConClave(clave) {
    process.env.ENCRYPTION_KEY = clave;
    delete require.cache[RUTA];
    return require(RUTA);
}

test('round-trip: cifra y vuelve igual', () => {
    const { encrypt, decrypt } = cargarConClave('clave-de-prueba-para-el-test-0001');
    const secreto = JSON.stringify({ token: 'abc123', refresh: 'xyz' });
    const cifrado = encrypt(secreto);
    assert.match(cifrado, /^[0-9a-f]+:[0-9a-f]+:[0-9a-f]+$/, 'formato iv:authTag:cifrado');
    assert.equal(decrypt(cifrado), secreto);
});

test('descifrar con OTRA clave TIRA (no devuelve el cifrado)', () => {
    const { encrypt } = cargarConClave('clave-de-prueba-para-el-test-0001');
    const cifrado = encrypt('token-secreto');

    const { decrypt } = cargarConClave('otra-clave-completamente-distinta-0002');
    assert.throws(
        () => decrypt(cifrado),
        /No se pudo descifrar/,
        'con clave ajena tiene que fallar, no devolver el cifrado',
    );
});

test('un cifrado manipulado TIRA', () => {
    const { encrypt, decrypt } = cargarConClave('clave-de-prueba-para-el-test-0001');
    const cifrado = encrypt('token-secreto');
    const partes = cifrado.split(':');
    // Cambia el auth tag: GCM tiene que detectarlo.
    const tag = partes[1];
    const tagAlterado = (tag[0] === 'a' ? 'b' : 'a') + tag.slice(1);
    assert.throws(() => decrypt(`${partes[0]}:${tagAlterado}:${partes[2]}`), /No se pudo descifrar/);
});

test('el texto legacy (sin ":") se devuelve tal cual, sin tirar', () => {
    const { decrypt } = cargarConClave('clave-de-prueba-para-el-test-0001');
    assert.equal(decrypt('token-en-claro-viejo'), 'token-en-claro-viejo');
    assert.equal(decrypt(''), '');
});

test('un token en formato CBC viejo TIRA (ya no se hace pasar por token)', () => {
    const { decrypt } = cargarConClave('clave-de-prueba-para-el-test-0001');
    assert.throws(() => decrypt('aabbcc:ddeeff'), /CBC viejo/);
});

test('si el cifrado falla, TIRA: nunca devuelve el secreto en claro', () => {
    const { encrypt } = cargarConClave('clave-de-prueba-para-el-test-0001');
    // Un valor no-string hace fallar cipher.update: ese es el camino del catch.
    assert.throws(() => encrypt({ no: 'es un string' }), /No se pudo cifrar/);
});

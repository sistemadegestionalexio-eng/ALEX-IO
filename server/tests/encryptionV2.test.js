/**
 * v2 del cifrado: derivación estricta + convivencia con lo legacy.
 *
 * La clave vieja (`substring(0,32).padEnd(32,'0')`) no se puede cambiar de
 * golpe porque los datos ya cifrados quedaron así. El formato v2 deja el dato
 * marcado para poder migrar de a poco y volver a la estricta al final.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const RUTA = require.resolve('../utils/encryptionHelper.js');

function cargar(env) {
    for (const k of ['ENCRYPTION_KEY', 'ENCRYPTION_KEY_V2']) delete process.env[k];
    Object.assign(process.env, env);
    delete require.cache[RUTA];
    return require(RUTA);
}

const CLAVE_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

test('sin V2: sigue el formato legacy de siempre', () => {
    const { encrypt, decrypt, tieneClaveV2 } = cargar({ ENCRYPTION_KEY: 'clave-vieja-de-prueba' });
    assert.equal(tieneClaveV2(), false);
    const cifrado = encrypt('token');
    assert.doesNotMatch(cifrado, /^v2:/, 'sin V2 no hay prefijo');
    assert.match(cifrado, /^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    assert.equal(decrypt(cifrado), 'token');
});

test('con V2: lo nuevo va con prefijo y se descifra', () => {
    const { encrypt, decrypt, tieneClaveV2 } = cargar({
        ENCRYPTION_KEY: 'clave-vieja-de-prueba',
        ENCRYPTION_KEY_V2: CLAVE_HEX,
    });
    assert.equal(tieneClaveV2(), true);
    const cifrado = encrypt('token-nuevo');
    assert.match(cifrado, /^v2:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    assert.equal(decrypt(cifrado), 'token-nuevo');
});

test('con V2: lo legacy se sigue descifrando (convivencia)', () => {
    const viejo = cargar({ ENCRYPTION_KEY: 'clave-vieja-de-prueba' });
    const cifradoLegacy = viejo.encrypt('dato-viejo');

    const nuevo = cargar({
        ENCRYPTION_KEY: 'clave-vieja-de-prueba',
        ENCRYPTION_KEY_V2: CLAVE_HEX,
    });
    assert.equal(nuevo.decrypt(cifradoLegacy), 'dato-viejo', 'un dato viejo tiene que seguir leyéndose');
});

test('un dato v2 SIN la clave V2 falla cerrado', () => {
    const conV2 = cargar({ ENCRYPTION_KEY: 'clave-vieja-de-prueba', ENCRYPTION_KEY_V2: CLAVE_HEX });
    const cifrado = conV2.encrypt('secreto');

    const sinV2 = cargar({ ENCRYPTION_KEY: 'clave-vieja-de-prueba' });
    assert.throws(() => sinV2.decrypt(cifrado), /falta ENCRYPTION_KEY_V2/);
});

test('claveEstricta: acepta 64 hex y base64 de 32 bytes, rechaza lo demás', () => {
    const { claveEstricta } = cargar({ ENCRYPTION_KEY: 'x' });
    assert.ok(claveEstricta(CLAVE_HEX), '64 hex');
    assert.ok(claveEstricta(Buffer.alloc(32, 7).toString('base64')), 'base64 de 32 bytes');
    assert.equal(claveEstricta('corta'), null);
    assert.equal(claveEstricta(''), null);
    assert.equal(claveEstricta(undefined), null);
    assert.equal(claveEstricta(Buffer.alloc(16, 1).toString('base64')), null, '16 bytes no alcanza');
});

test('una V2 inválida se ignora y no rompe: sigue legacy', () => {
    const { encrypt, tieneClaveV2 } = cargar({
        ENCRYPTION_KEY: 'clave-vieja-de-prueba',
        ENCRYPTION_KEY_V2: 'muy-corta',
    });
    assert.equal(tieneClaveV2(), false);
    assert.doesNotMatch(encrypt('x'), /^v2:/);
});

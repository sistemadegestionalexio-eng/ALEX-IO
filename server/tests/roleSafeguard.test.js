/**
 * P0: el rol de user_metadata no puede conceder SUPERADMIN.
 *
 * `user_metadata` lo escribe el propio usuario desde Supabase Auth. Antes,
 * buildToken aceptaba `role === 'SUPERADMIN'` ahí y firmaba un token con
 * `tenantId: 'tenant_superadmin'`: cualquiera con una cuenta se hacía admin.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { rolEfectivo } = require('../utils/roleSafeguard');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

test('rolEfectivo -- user_metadata PARTNER se respeta', () => {
    assert.equal(rolEfectivo('PARTNER', false), 'PARTNER');
    assert.equal(rolEfectivo('TENANT', false), 'TENANT');
    assert.equal(rolEfectivo('TEAM_MEMBER', false), 'TEAM_MEMBER');
});

test('rolEfectivo -- user_metadata SUPERADMIN SIN admin se degrada a OWNER', () => {
    assert.equal(rolEfectivo('SUPERADMIN', false), 'OWNER', 'este es el agujero que se cierra');
});

test('rolEfectivo -- el admin de la lista de emails SI es SUPERADMIN', () => {
    assert.equal(rolEfectivo(null, true), 'SUPERADMIN');
    assert.equal(rolEfectivo('SUPERADMIN', true), 'SUPERADMIN');
});

test('rolEfectivo -- sin rol, OWNER; tolera mayusculas y espacios', () => {
    assert.equal(rolEfectivo(undefined, false), 'OWNER');
    assert.equal(rolEfectivo('', false), 'OWNER');
    assert.equal(rolEfectivo(' partner ', false), 'PARTNER');
    assert.equal(rolEfectivo('superadmin', false), 'OWNER', 'ni en minusculas escala');
});

test('CABLEADO -- los tres puntos usan rolEfectivo y no el patron vulnerable', () => {
    // El comportamiento vive en rolEfectivo (arriba). Esto fija el cableado:
    // si alguien "arregla" un buildToken volviendo a leer el rol crudo, cae aca.
    const fs = require('node:fs');
    const path = require('node:path');
    const archivos = {
        'index.js': fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8'),
        'middleware/auth.js': fs.readFileSync(path.join(__dirname, '..', 'middleware', 'auth.js'), 'utf8'),
    };

    for (const [nombre, texto] of Object.entries(archivos)) {
        assert.match(texto, /rolEfectivo\(/, `${nombre} tiene que usar rolEfectivo`);

        // Patrones viejos que concedian privilegios desde user_metadata.
        assert.doesNotMatch(
            texto,
            /user\.user_metadata\?\.role \|\| 'OWNER'/,
            `${nombre} volvio a leer el rol crudo de user_metadata`,
        );
        assert.doesNotMatch(
            texto,
            /\|\| userRole === 'SUPERADMIN'/,
            `${nombre} volvio a dejar que el rol decida ser admin`,
        );
    }
});

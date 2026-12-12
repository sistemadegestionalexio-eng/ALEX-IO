/**
 * tests/ycloudAdapterByoFailClosed.test.js — punto 1 del plan BYO de YCloud
 * (docs/PENDIENTES-ALEXIO.md punto 0, 12 dic 2026): en modo `propia`, el
 * adapter nunca debe caer a la YCLOUD_API_KEY global de la plataforma si al
 * comercio le falta la suya -- eso es exactamente el agujero que el modo
 * BYO busca cerrar (el dueño seguiría pagando sin enterarse).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

test('modo propia sin apiKey -- falla cerrado, nunca usa YCLOUD_API_KEY global', (t) => {
    const prevGlobalKey = process.env.YCLOUD_API_KEY;
    process.env.YCLOUD_API_KEY = 'clave-global-de-la-plataforma';
    t.after(() => {
        if (prevGlobalKey === undefined) delete process.env.YCLOUD_API_KEY; else process.env.YCLOUD_API_KEY = prevGlobalKey;
    });

    const YCloudAdapter = freshRequire('services/ycloudAdapter.js');
    assert.throws(
        () => new YCloudAdapter({ mode: 'propia', wabaId: 'waba1', phoneNumberId: 'phone1' }),
        /modo "propia" requiere la apiKey propia/
    );
});

test('modo propia con apiKey propia -- usa esa clave, no la global', (t) => {
    const prevGlobalKey = process.env.YCLOUD_API_KEY;
    process.env.YCLOUD_API_KEY = 'clave-global-de-la-plataforma';
    t.after(() => {
        if (prevGlobalKey === undefined) delete process.env.YCLOUD_API_KEY; else process.env.YCLOUD_API_KEY = prevGlobalKey;
    });

    const YCloudAdapter = freshRequire('services/ycloudAdapter.js');
    const adapter = new YCloudAdapter({ mode: 'propia', apiKey: 'clave-propia-del-comercio', wabaId: 'waba1', phoneNumberId: 'phone1' });
    assert.equal(adapter.apiKey, 'clave-propia-del-comercio');
    assert.notEqual(adapter.apiKey, process.env.YCLOUD_API_KEY);
});

test('modo plataforma (default) sin apiKey -- sigue cayendo a la clave global, comportamiento de siempre', (t) => {
    const prevGlobalKey = process.env.YCLOUD_API_KEY;
    process.env.YCLOUD_API_KEY = 'clave-global-de-la-plataforma';
    t.after(() => {
        if (prevGlobalKey === undefined) delete process.env.YCLOUD_API_KEY; else process.env.YCLOUD_API_KEY = prevGlobalKey;
    });

    const YCloudAdapter = freshRequire('services/ycloudAdapter.js');
    const adapter = new YCloudAdapter({ wabaId: 'waba1', phoneNumberId: 'phone1' });
    assert.equal(adapter.apiKey, 'clave-global-de-la-plataforma');
});

test('sin mode explícito, nunca interpreta como propia (evita un fail-closed accidental en comercios existentes)', (t) => {
    const prevGlobalKey = process.env.YCLOUD_API_KEY;
    process.env.YCLOUD_API_KEY = 'clave-global-de-la-plataforma';
    t.after(() => {
        if (prevGlobalKey === undefined) delete process.env.YCLOUD_API_KEY; else process.env.YCLOUD_API_KEY = prevGlobalKey;
    });

    const YCloudAdapter = freshRequire('services/ycloudAdapter.js');
    assert.doesNotThrow(() => new YCloudAdapter({ wabaId: 'waba1', phoneNumberId: 'phone1' }));
});

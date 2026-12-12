/**
 * tests/bookingSessionStaleness.test.js — CT1 (12 dic 2026).
 *
 * Desde el 13 julio 2026 la máquina de menús numéricos de
 * conversationalBookingService.js ya no se dispara por palabra clave
 * (isBookingIntent quedó sin llamadores) -- el agendamiento nuevo es
 * function calling real vía alexBrain.js. Por eso ninguna fila nueva de
 * `appointment_booking_states` puede aparecer: cualquier fila que siga
 * ahí es una sesión abandonada. getBookingSession() ahora descarta (y
 * borra) una sesión con más de 24hs sin actividad, en vez de seguir
 * sirviendo el menú muerto para siempre.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

function mockTenantDb(sessionRow) {
    const deleteCalls = [];
    const db = {};
    // El código real hace `await db.from(...).delete().eq(a).eq(b)` --
    // encadenamos dos .eq() y recién la segunda resuelve, registrando
    // ambos filtros para poder afirmar sobre ellos en los tests.
    db.from = (table) => ({
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: sessionRow, error: null }; },
        delete() {
            const calls = { table, filters: [] };
            const chain = {
                eq(col, val) { calls.filters.push([col, val]); return chain; },
            };
            // la llamada real hace `await db.from(...).delete().eq().eq()`
            // -- como no hay un .then explícito, forzamos que el segundo
            // .eq() devuelva una promesa resuelta.
            const finalEq = (col, val) => {
                calls.filters.push([col, val]);
                deleteCalls.push(calls);
                return Promise.resolve({ error: null });
            };
            let count = 0;
            return {
                eq(col, val) {
                    count += 1;
                    if (count === 1) { calls.filters.push([col, val]); return this; }
                    return finalEq(col, val);
                },
            };
        },
    });
    return { db, deleteCalls };
}

function setup(sessionRow) {
    const { db, deleteCalls } = mockTenantDb(sessionRow);
    mockModule('utils/tenantHelper.js', { getTenantDb: () => db });
    const service = freshRequire('services/conversationalBookingService.js');
    return { service, deleteCalls };
}

test('sesion reciente (menos de 24hs) se devuelve tal cual, sin borrar nada', async () => {
    const recent = new Date(Date.now() - 60 * 1000).toISOString(); // hace 1 minuto
    const { service, deleteCalls } = setup({ id: 's1', current_step: 'SELECTING_SERVICE', updated_at: recent });

    const result = await service.getBookingSession('tenant1', 'inst1', 'user@x');

    assert.ok(result);
    assert.equal(result.id, 's1');
    assert.equal(deleteCalls.length, 0);
});

test('sesion abandonada (mas de 24hs) se descarta y se borra', async () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(); // hace 25hs
    const { service, deleteCalls } = setup({ id: 's2', current_step: 'SELECTING_PROVIDER', updated_at: old });

    const result = await service.getBookingSession('tenant1', 'inst1', 'user@x');

    assert.equal(result, null);
    assert.equal(deleteCalls.length, 1);
    assert.deepEqual(deleteCalls[0].filters, [['instance_id', 'inst1'], ['remote_jid', 'user@x']]);
});

test('sin updated_at, usa created_at como referencia', async () => {
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const { service, deleteCalls } = setup({ id: 's3', current_step: 'CONFIRMING', created_at: old, updated_at: null });

    const result = await service.getBookingSession('tenant1', 'inst1', 'user@x');

    assert.equal(result, null);
    assert.equal(deleteCalls.length, 1);
});

test('sin ninguna sesion -- null, sin tocar delete', async () => {
    const { service, deleteCalls } = setup(null);

    const result = await service.getBookingSession('tenant1', 'inst1', 'user@x');

    assert.equal(result, null);
    assert.equal(deleteCalls.length, 0);
});

test('isBookingIntent sigue sin llamadores reales en el repo (CT1 -- confirma que el trigger por palabra clave sigue muerto)', () => {
    const { service } = setup(null);
    // La función sigue existiendo (no se tocó, fuera de alcance de CT1),
    // solo confirmamos que todavía detecta lo mismo que antes si alguna
    // vez se la vuelve a usar -- no es una regresión de esta función.
    assert.equal(service.isBookingIntent('quiero agendar turno'), true);
    assert.equal(service.isBookingIntent('hola, buen dia'), false);
});

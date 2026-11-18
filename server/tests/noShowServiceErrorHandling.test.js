/**
 * tests/noShowServiceErrorHandling.test.js — A18, tanda 3 (18 nov 2026).
 *
 * El insert en lead_notes estaba dentro de un try/catch cuyo catch nunca
 * corría (insert() no tira ante un error de Postgrest). Severidad baja
 * (es solo una nota informativa en el CRM, el update real de 'no-show'
 * ya está correctamente chequeado), pero sigue siendo una escritura que
 * desaparecía en silencio.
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

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

function makeBuilder(resolveFn) {
    const builder = {};
    ['select', 'eq', 'in', 'lt', 'limit', 'update', 'insert'].forEach(m => { builder[m] = () => builder; });
    builder.then = (res, rej) => Promise.resolve(resolveFn()).then(res, rej);
    return builder;
}

function makeSupabaseMock(queueByTable) {
    return {
        from: (table) => {
            const queue = queueByTable[table];
            let result;
            if (Array.isArray(queue)) {
                result = queue.length ? queue.shift() : { data: null, error: null };
            } else {
                result = queue || { data: null, error: null };
            }
            return makeBuilder(() => result);
        }
    };
}

function captureConsole() {
    const warns = [];
    const original = console.warn;
    console.warn = (...args) => warns.push(args);
    return { warns, restore: () => { console.warn = original; } };
}

test('markNoShows -- falla el insert en lead_notes: se loguea (console.warn) y el update de no-show ya quedó hecho', async () => {
    mockModule('services/supabaseClient.js', {
        supabase: makeSupabaseMock({
            appointments: [
                { data: [{ id: 'apt-1', customer_id: 'lead-1', start_time: new Date().toISOString(), services: { name: 'Corte' } }], error: null }, // candidates
                { data: null, error: null } // update a no-show OK
            ],
            lead_notes: [{ data: null, error: PG_ERROR }] // el foco
        }),
        supabaseAdmin: null
    });
    mockModule('services/redisService.js', { redis: null });
    const { markNoShows } = freshRequire('services/noShowService.js');

    const cap = captureConsole();
    try {
        await markNoShows();
    } finally {
        cap.restore();
    }

    const logged = cap.warns.find(a => String(a[0]).includes('note logging failed'));
    assert.ok(logged, 'antes este catch nunca corría -- insert() no tira ante un error de Postgrest sin el `if (error) throw`');
});

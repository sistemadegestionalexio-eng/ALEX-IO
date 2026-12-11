/**
 * tests/dbFailoverClient.test.js — 10 dic 2026, Fase 2 del watchdog de
 * Supabase. Cubre el Proxy de dbFailoverClient.js: alcance acotado a
 * .from(table).select() (espejo de Neon) e .insert() (cola local);
 * .update/.upsert/.delete/.rpc/.auth SIEMPRE van al cliente real, con o
 * sin failover activo (fuera de alcance a propósito, ver el comentario
 * del archivo). Mockea @supabase/supabase-js (createClient) y
 * ./writeQueue para no depender de red ni del filesystem real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

function makeFakeBuilder(label) {
    const calls = [];
    const builder = { _label: label, _calls: calls };
    ['select', 'eq', 'limit', 'order', 'single', 'maybeSingle', 'update', 'upsert', 'delete'].forEach((m) => {
        builder[m] = (...args) => { calls.push([m, ...args]); return builder; };
    });
    // insert() se usa en deactivateFailover() para reproducir la cola --
    // ahí se awaitea directo (sin encadenar), así que alcanza con un
    // thenable que resuelve {data: null, error: null}.
    builder.insert = (...args) => {
        calls.push(['insert', ...args]);
        return { ...builder, then: (res) => Promise.resolve({ data: null, error: null }).then(res) };
    };
    return builder;
}

function makeFakeSdkClient(label) {
    const froms = [];
    return {
        _label: label,
        _froms: froms,
        from: (table) => { const b = makeFakeBuilder(`${label}:${table}`); froms.push({ table, builder: b }); return b; },
        rpc: (...args) => ({ _label: label, _rpcArgs: args }),
        auth: { _label: label },
    };
}

function mockWriteQueue() {
    const enqueued = [];
    mockModule('services/writeQueue.js', {
        enqueue: (entry) => enqueued.push(entry),
        drain: async (replayFn) => {
            let replayed = 0;
            for (const entry of enqueued.splice(0)) {
                const { error } = await replayFn(entry);
                if (error) return { replayed, remaining: 1, failed: true };
                replayed += 1;
            }
            return { replayed, remaining: 0, failed: false };
        },
    });
    return enqueued;
}

function load({ neonConfigured = false } = {}) {
    const enqueued = mockWriteQueue();
    const mirrorSdkClient = makeFakeSdkClient('mirror');
    mockPackage('@supabase/supabase-js', { createClient: () => mirrorSdkClient });
    if (neonConfigured) {
        process.env.NEON_POSTGREST_URL = 'https://neon-mirror.example.test';
        process.env.NEON_POSTGREST_KEY = 'fake-key';
    } else {
        delete process.env.NEON_POSTGREST_URL;
        delete process.env.NEON_POSTGREST_KEY;
    }
    const mod = freshRequire('services/dbFailoverClient.js');
    mod.__resetForTests();
    return { ...mod, enqueued, mirrorSdkClient };
}

test('sin failover activo -- .from(table).select()/.insert()/.update() van TODOS al cliente real, sin cambios', () => {
    const { createFailoverClient, isFailoverActive } = load({ neonConfigured: true });
    assert.equal(isFailoverActive(), false);
    const real = makeFakeSdkClient('real');
    const wrapped = createFailoverClient(real);

    const sel = wrapped.from('messages').select('*').eq('id', 1);
    assert.equal(sel._label, 'real:messages');

    const ins = wrapped.from('messages').insert({ id: 1 });
    assert.equal(ins._label, 'real:messages');

    const upd = wrapped.from('messages').update({ x: 1 }).eq('id', 1);
    assert.equal(upd._label, 'real:messages');
});

test('con failover activo y Neon configurado -- .select() se redirige al espejo, .insert() se encola (no toca la red)', async () => {
    const { createFailoverClient, activateFailover, enqueued, mirrorSdkClient } = load({ neonConfigured: true });
    activateFailover();
    const real = makeFakeSdkClient('real');
    const wrapped = createFailoverClient(real);

    const sel = wrapped.from('business_settings').select('tenant_id').limit(1);
    assert.equal(sel._label, 'mirror:business_settings', 'select debe ir al espejo de Neon');
    assert.equal(real._froms.length, 0, 'el cliente real no debe haber sido tocado para la lectura');

    const insertResult = await wrapped.from('messages').insert({ body: 'hola' });
    assert.deepEqual(insertResult, { data: null, error: null });
    assert.equal(enqueued.length, 1);
    assert.deepEqual(enqueued[0], { table: 'messages', row: { body: 'hola' } });
    assert.equal(real._froms.length, 0, 'el insert encolado no debe haber tocado el cliente real');
    assert.equal(mirrorSdkClient._froms.length, 1, 'tampoco debe haber escrito en el espejo de Neon (split-brain)');
});

test('el stub del insert encolado soporta encadenar .select()/.single() sin romper, igual resuelve data: null', async () => {
    const { createFailoverClient, activateFailover } = load({ neonConfigured: true });
    activateFailover();
    const wrapped = createFailoverClient(makeFakeSdkClient('real'));
    const result = await wrapped.from('leads').insert({ name: 'x' }).select().single();
    assert.deepEqual(result, { data: null, error: null });
});

test('con failover activo pero SIN Neon configurado -- .select() cae al cliente real (no hay espejo al cual ir)', () => {
    const { createFailoverClient, activateFailover } = load({ neonConfigured: false });
    activateFailover();
    const real = makeFakeSdkClient('real');
    const wrapped = createFailoverClient(real);
    const sel = wrapped.from('business_settings').select('tenant_id');
    assert.equal(sel._label, 'real:business_settings');
});

test('update/upsert/delete/rpc/auth -- siempre van al cliente real, con o sin failover activo (fuera de alcance)', () => {
    const { createFailoverClient, activateFailover } = load({ neonConfigured: true });
    const real = makeFakeSdkClient('real');
    const wrapped = createFailoverClient(real);

    assert.equal(wrapped.from('messages').upsert({ id: 1 })._label, 'real:messages');
    assert.equal(wrapped.from('messages').delete()._label, 'real:messages');
    assert.equal(wrapped.rpc('some_fn')._label, 'real');
    assert.equal(wrapped.auth._label, 'real');

    activateFailover();
    assert.equal(wrapped.from('messages').upsert({ id: 1 })._label, 'real:messages', 'upsert sigue yendo al real incluso con failover activo');
    assert.equal(wrapped.from('messages').delete()._label, 'real:messages', 'delete sigue yendo al real incluso con failover activo');
    assert.equal(wrapped.rpc('some_fn')._label, 'real', 'rpc sigue yendo al real incluso con failover activo');
});

test('activateFailover -- es idempotente (llamarlo dos veces no rompe nada)', () => {
    const { activateFailover, isFailoverActive } = load({ neonConfigured: true });
    activateFailover();
    activateFailover();
    assert.equal(isFailoverActive(), true);
});

test('deactivateFailover -- si no estaba activo, no hace nada y no llama a drain', async () => {
    const { deactivateFailover, isFailoverActive } = load({ neonConfigured: true });
    const result = await deactivateFailover(makeFakeSdkClient('real'));
    assert.deepEqual(result, { replayed: 0, remaining: 0, failed: false });
    assert.equal(isFailoverActive(), false);
});

test('deactivateFailover -- reproduce la cola contra el cliente pasado y, si se vacía, desactiva el failover', async () => {
    const { createFailoverClient, activateFailover, deactivateFailover, isFailoverActive } = load({ neonConfigured: true });
    const real = makeFakeSdkClient('real');
    const wrapped = createFailoverClient(real);
    activateFailover();
    await wrapped.from('messages').insert({ id: 1 });

    const result = await deactivateFailover(real);
    assert.deepEqual(result, { replayed: 1, remaining: 0, failed: false });
    assert.equal(isFailoverActive(), false);
});

/**
 * tests/campaignRoutesBroadcastLogErrorHandling.test.js — A18, tanda 2
 * (18 nov 2026).
 *
 * POST /api/saas/broadcast (routes/saas/campaignRoutes.js) -- el insert
 * en `messages` que registra cada envío de broadcast en el historial de
 * chat tenía un doble swallow: `.then(()=>{}).catch(()=>{})`. El mensaje
 * YA se mandó de verdad (adapter.sendMessage ya resolvió, job.sent++ ya
 * contado) -- esto es solo el registro para el historial, así que se
 * loguea si falla, sin notificar (no hay riesgo de reenvío ni de plata,
 * solo un hueco en el historial de chat).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockBarePackage(name, exportsObj) {
    const full = require.resolve(name);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
class FakeQueue {
    constructor(name) { this.name = name; }
    process() {}
    on() {}
    add() { return Promise.resolve({ id: 'fake' }); }
}
mockBarePackage('bull', FakeQueue);
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (...args) => calls.push(args);
    return { calls, restore: () => { console.error = original; } };
}

function setup({ messagesInsertError = null } = {}) {
    const client = {
        from(table) {
            if (table === 'messages') {
                return { insert: () => Promise.resolve({ data: null, error: messagesInsertError }) };
            }
            return { select: () => ({ eq: () => ({ single: async () => ({ data: null, error: null }) }) }) };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: client, isSupabaseEnabled: true });
    mockModule('services/adapterFactory.js', { getAdapter: () => ({ sendMessage: async () => ({ ok: true }) }) });
    mockModule('services/whatsappSaas.js', { whatsappSockets: {} });
    mockModule('services/campaignQueueService.js', {
        getOfficialChannelDailyCap: async () => 200,
        mergeDelayConfig: (x) => x
    });

    const { clientConfigs } = freshRequire('services/whatsapp/whatsappRuntimeState.js');
    clientConfigs.set('instance-1', { instanceId: 'instance-1', provider: 'baileys', tenantId: 'tenant-1', companyName: 'Test Co' });

    const router = freshRequire('routes/saas/campaignRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: 'tenant-1', role: 'OWNER' }; next(); });
    app.use('/api/saas', router);
    return { app };
}

async function postBroadcast(app, body) {
    const server = app.listen(0);
    server.unref();
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/saas/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify(body)
    });
    const resBody = await res.json().catch(() => null);
    return { status: res.status, body: resBody, server };
}

async function flush(n = 5) {
    for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
}

// campaignRoutes.js's /broadcast agenda, al terminar, un
// setTimeout(..., 2 horas) SIN .unref() para limpiar broadcastJobs más
// tarde (routes/saas/campaignRoutes.js, fuera del alcance de A18 --
// bug de limpieza preexistente, no de chequeo de error). Sin esto, ese
// timer deja vivo el proceso 2 horas y cuelga tanto `node --test` como
// `node` plano al correr este archivo solo. Se parchea setTimeout
// temporalmente para des-referenciarlos (unref) -- no cambia el
// comportamiento real, solo evita que el test quede colgado.
function withUnrefedTimers(fn) {
    const originalSetTimeout = global.setTimeout;
    global.setTimeout = (...args) => {
        const handle = originalSetTimeout(...args);
        if (handle && typeof handle.unref === 'function') handle.unref();
        return handle;
    };
    return fn().finally(() => { global.setTimeout = originalSetTimeout; });
}

test('falla el insert en messages tras un envío real -- se loguea con detalle real, no se traga en silencio', () => withUnrefedTimers(async () => {
    const { app } = setup({ messagesInsertError: PG_ERROR });

    const cap = captureConsoleError();
    const { status, body, server } = await postBroadcast(app, {
        instanceId: 'instance-1',
        phones: ['+5491100000000'],
        message: 'Hola, oferta especial'
    });
    assert.equal(status, 200);
    assert.equal(body.success, true);

    await flush(10);
    cap.restore();
    server.closeAllConnections();
    server.close();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo del insert en messages debía loguearse con detalle real');
}));

test('insert en messages sale bien -- no loguea nada (camino feliz intacto)', () => withUnrefedTimers(async () => {
    const { app } = setup({ messagesInsertError: null });

    const cap = captureConsoleError();
    const { status, server } = await postBroadcast(app, {
        instanceId: 'instance-1',
        phones: ['+5491100000001'],
        message: 'Hola de nuevo'
    });
    assert.equal(status, 200);

    await flush(10);
    cap.restore();
    server.closeAllConnections();
    server.close();

    assert.equal(cap.calls.length, 0);
}));

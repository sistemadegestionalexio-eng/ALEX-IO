/**
 * tests/dbWatchdogService.test.js — 10 dic 2026, incidente de Disk IO
 * Budget agotado. Cubre:
 *  - Fase 1: checkHealth() detecta éxito/error/timeout contra supabaseRaw
 *    (nunca el cliente envuelto -- si no, mediría la salud del espejo de
 *    Neon en vez de la de Supabase real); tick() pausa los processors de
 *    fondo tras fallos seguidos y los reanuda tras éxitos seguidos,
 *    avisando por el pager.
 *  - Fase 2: tick() activa el failover (dbFailoverClient) al pausar, y al
 *    recuperarse intenta reproducir la cola de escrituras ANTES de
 *    reanudar -- si queda algo sin reproducir, se mantiene pausado.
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

function makeDelayedSupabaseMock(resolveFn, delayMs = 0) {
    const builder = {};
    ['select', 'limit'].forEach((m) => { builder[m] = () => builder; });
    builder.then = (res, rej) => new Promise((resolve) => setTimeout(resolve, delayMs))
        .then(() => resolveFn())
        .then(res, rej);
    return { from: () => builder };
}

function mockManagedProcessors() {
    // Mismos modulePath que MANAGED_PROCESSORS en dbWatchdogService.js --
    // un spy liviano por cada stop*/start* real que el watchdog llama.
    const calls = { stopped: [], started: [] };
    const makePair = (stopFn, startFn) => ({
        [stopFn]: () => calls.stopped.push(stopFn),
        [startFn]: (intervalMs) => calls.started.push([startFn, intervalMs]),
    });
    mockModule('services/reminderService.js', makePair('stopReminderProcessor', 'startReminderProcessor'));
    mockModule('services/paymentReminderService.js', makePair('stopPaymentReminderProcessor', 'startPaymentReminderProcessor'));
    mockModule('services/courseReminderService.js', makePair('stopCourseReminderProcessor', 'startCourseReminderProcessor'));
    mockModule('services/noShowService.js', makePair('stopNoShowProcessor', 'startNoShowProcessor'));
    mockModule('services/dialerReconciliationService.js', makePair('stopDialerReconciliationProcessor', 'startDialerReconciliationProcessor'));
    mockModule('services/whatsapp/whatsappGroupService.js', {
        ...makePair('stopWhatsAppGroupContentProcessor', 'startWhatsAppGroupContentProcessor'),
        ...makePair('stopGroupCsvExportProcessor', 'startGroupCsvExportProcessor'),
    });
    return calls;
}

function mockPager() {
    const alerts = [];
    mockModule('utils/pager.js', {
        sendPagerAlert: async (type, message, severity) => { alerts.push({ type, message, severity }); },
    });
    return alerts;
}

/**
 * @param {{replayed:number, remaining:number, failed:boolean}} [initialDrainResult]
 * El objeto devuelto expone `drainResult` como propiedad mutable -- cambiarla
 * entre llamadas a tick() dentro del MISMO test (sin volver a mockear/re-
 * requerir el módulo, que perdería el estado interno de dbWatchdogService).
 */
function mockDbFailoverClient(initialDrainResult = { replayed: 0, remaining: 0, failed: false }) {
    const calls = { activated: 0, deactivatedWith: [], drainResult: initialDrainResult };
    mockModule('services/dbFailoverClient.js', {
        activateFailover: () => { calls.activated += 1; },
        deactivateFailover: async (realClient) => {
            calls.deactivatedWith.push(realClient);
            return calls.drainResult;
        },
    });
    return calls;
}

test('checkHealth -- true cuando Supabase responde sin error', async () => {
    mockModule('services/supabaseClient.js', {
        supabaseRaw: makeDelayedSupabaseMock(() => ({ data: [{ tenant_id: 't1' }], error: null })),
        isSupabaseEnabled: true,
    });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), true);
});

test('checkHealth -- false cuando Supabase devuelve un error de Postgrest', async () => {
    mockModule('services/supabaseClient.js', {
        supabaseRaw: makeDelayedSupabaseMock(() => ({ data: null, error: { message: 'connection refused' } })),
        isSupabaseEnabled: true,
    });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), false);
});

test('checkHealth -- false cuando la query tarda más que el timeout (base degradada, no corta)', async () => {
    process.env.DB_WATCHDOG_TIMEOUT_MS = '50';
    mockModule('services/supabaseClient.js', {
        // Nunca resuelve dentro de los 50ms del timeout -- simula un 522/disco agotado.
        supabaseRaw: makeDelayedSupabaseMock(() => ({ data: [], error: null }), 5000),
        isSupabaseEnabled: true,
    });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), false);
    delete process.env.DB_WATCHDOG_TIMEOUT_MS;
});

test('checkHealth -- true sin consultar nada si Supabase está apagado a propósito', async () => {
    mockModule('services/supabaseClient.js', { supabaseRaw: null, isSupabaseEnabled: false });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), true);
});

test('tick -- tras 3 fallos seguidos pausa los processors, activa el failover y avisa CRITICAL; tras 3 éxitos seguidos (con la cola ya vacía) los reanuda, desactiva el failover y avisa INFO', async () => {
    let healthy = false;
    const supabaseRawMock = {
        from: () => ({
            select: function () { return this; },
            limit: function () { return this; },
            then: (res) => Promise.resolve(healthy ? { data: [{}], error: null } : { data: null, error: { message: 'timeout' } }).then(res),
        }),
    };
    mockModule('services/supabaseClient.js', { supabaseRaw: supabaseRawMock, isSupabaseEnabled: true });
    const calls = mockManagedProcessors();
    const alerts = mockPager();
    const failover = mockDbFailoverClient({ replayed: 0, remaining: 0, failed: false });
    const { tick } = freshRequire('services/dbWatchdogService.js');

    // 2 fallos: todavía no pausa (umbral es 3 seguidos).
    await tick();
    await tick();
    assert.equal(calls.stopped.length, 0, 'no debería pausar antes del umbral de 3 fallos seguidos');
    assert.equal(failover.activated, 0, 'no debería activar el failover antes del umbral');

    // 3er fallo seguido: pausa, activa failover y avisa CRITICAL.
    await tick();
    assert.equal(calls.stopped.length, 7, 'debería pausar los 7 processors manejados (5 servicios + 2 de whatsappGroupService)');
    assert.equal(failover.activated, 1, 'debería activar el failover al pausar');
    const critical = alerts.find((a) => a.severity === 'CRITICAL');
    assert.ok(critical, 'debería haber mandado un aviso CRITICAL al pausar');

    // Se recupera la base.
    healthy = true;
    await tick();
    await tick();
    assert.equal(calls.started.length, 0, 'no debería reanudar antes del umbral de 3 éxitos seguidos');
    assert.equal(failover.deactivatedWith.length, 0, 'no debería intentar desactivar el failover antes del umbral');

    await tick();
    assert.equal(calls.started.length, 7, 'debería reanudar los 7 processors tras 3 éxitos seguidos');
    assert.equal(failover.deactivatedWith.length, 1, 'debería intentar desactivar el failover al cumplirse el umbral');
    assert.equal(failover.deactivatedWith[0], supabaseRawMock, 'debería reproducir la cola contra el cliente REAL (supabaseRaw), nunca el envuelto');
    const info = alerts.find((a) => a.severity === 'INFO');
    assert.ok(info, 'debería haber mandado un aviso INFO al reanudar');
});

test('tick -- si quedan escrituras sin reproducir al recuperarse, NO reanuda los processors (se mantiene pausado y reintenta)', async () => {
    let healthy = false;
    const supabaseRawMock = {
        from: () => ({
            select: function () { return this; },
            limit: function () { return this; },
            then: (res) => Promise.resolve(healthy ? { data: [{}], error: null } : { data: null, error: { message: 'timeout' } }).then(res),
        }),
    };
    mockModule('services/supabaseClient.js', { supabaseRaw: supabaseRawMock, isSupabaseEnabled: true });
    const calls = mockManagedProcessors();
    const alerts = mockPager();
    // El drenaje de la cola sigue fallando (quedan 2 escrituras sin reproducir).
    const failover = mockDbFailoverClient({ replayed: 1, remaining: 2, failed: true });
    const { tick } = freshRequire('services/dbWatchdogService.js');

    await tick(); await tick(); await tick(); // pausa
    healthy = true;
    await tick(); await tick(); await tick(); // 3 éxitos seguidos, pero el drenaje falla

    assert.equal(calls.started.length, 0, 'NO debería reanudar los processors si quedan escrituras sin reproducir');
    assert.ok(!alerts.some((a) => a.severity === 'INFO'), 'no debería avisar recuperación todavía');

    // Un chequeo exitoso más reintenta el drenaje -- ahora sí se vacía.
    failover.drainResult = { replayed: 2, remaining: 0, failed: false };
    await tick();
    assert.equal(calls.started.length, 7, 'al vaciarse la cola, el siguiente chequeo exitoso sí debería reanudar');
});

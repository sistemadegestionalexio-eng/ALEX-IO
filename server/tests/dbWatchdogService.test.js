/**
 * tests/dbWatchdogService.test.js — Fase 1 del watchdog de salud de
 * Supabase (10 dic 2026, incidente de Disk IO Budget agotado). Cubre:
 * checkHealth() detecta éxito/error/timeout, y tick() pausa los processors
 * de fondo tras fallos seguidos y los reanuda tras éxitos seguidos,
 * avisando por el pager (con el cooldown de pager.js ya probado aparte).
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

test('checkHealth -- true cuando Supabase responde sin error', async () => {
    mockModule('services/supabaseClient.js', {
        supabase: makeDelayedSupabaseMock(() => ({ data: [{ tenant_id: 't1' }], error: null })),
        isSupabaseEnabled: true,
    });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), true);
});

test('checkHealth -- false cuando Supabase devuelve un error de Postgrest', async () => {
    mockModule('services/supabaseClient.js', {
        supabase: makeDelayedSupabaseMock(() => ({ data: null, error: { message: 'connection refused' } })),
        isSupabaseEnabled: true,
    });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), false);
});

test('checkHealth -- false cuando la query tarda más que el timeout (base degradada, no corta)', async () => {
    process.env.DB_WATCHDOG_TIMEOUT_MS = '50';
    mockModule('services/supabaseClient.js', {
        // Nunca resuelve dentro de los 50ms del timeout -- simula un 522/disco agotado.
        supabase: makeDelayedSupabaseMock(() => ({ data: [], error: null }), 5000),
        isSupabaseEnabled: true,
    });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), false);
    delete process.env.DB_WATCHDOG_TIMEOUT_MS;
});

test('checkHealth -- true sin consultar nada si Supabase está apagado a propósito', async () => {
    mockModule('services/supabaseClient.js', { supabase: null, isSupabaseEnabled: false });
    const { checkHealth } = freshRequire('services/dbWatchdogService.js');
    assert.equal(await checkHealth(), true);
});

test('tick -- tras 3 fallos seguidos pausa los processors y avisa CRITICAL; tras 3 éxitos seguidos los reanuda y avisa INFO', async () => {
    let healthy = false;
    mockModule('services/supabaseClient.js', {
        supabase: {
            from: () => ({
                select: function () { return this; },
                limit: function () { return this; },
                then: (res) => Promise.resolve(healthy ? { data: [{}], error: null } : { data: null, error: { message: 'timeout' } }).then(res),
            }),
        },
        isSupabaseEnabled: true,
    });
    const calls = mockManagedProcessors();
    const alerts = mockPager();
    const { tick } = freshRequire('services/dbWatchdogService.js');

    // 2 fallos: todavía no pausa (umbral es 3 seguidos).
    await tick();
    await tick();
    assert.equal(calls.stopped.length, 0, 'no debería pausar antes del umbral de 3 fallos seguidos');

    // 3er fallo seguido: pausa y avisa CRITICAL.
    await tick();
    assert.equal(calls.stopped.length, 7, 'debería pausar los 7 processors manejados (5 servicios + 2 de whatsappGroupService)');
    const critical = alerts.find((a) => a.severity === 'CRITICAL');
    assert.ok(critical, 'debería haber mandado un aviso CRITICAL al pausar');

    // Se recupera la base.
    healthy = true;
    await tick();
    await tick();
    assert.equal(calls.started.length, 0, 'no debería reanudar antes del umbral de 3 éxitos seguidos');

    await tick();
    assert.equal(calls.started.length, 7, 'debería reanudar los 7 processors tras 3 éxitos seguidos');
    const info = alerts.find((a) => a.severity === 'INFO');
    assert.ok(info, 'debería haber mandado un aviso INFO al reanudar');
});

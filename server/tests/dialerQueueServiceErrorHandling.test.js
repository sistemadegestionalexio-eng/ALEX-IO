/**
 * tests/dialerQueueServiceErrorHandling.test.js — A18, tanda 2 (18 nov
 * 2026).
 *
 * dialerQueueService.js tenía 3 escrituras a dialer_call_log sin chequear
 * `error`. Mismo patrón de A18: el cliente de Supabase no tira excepción
 * ante un error de Postgrest, así que cualquier llamada sin chequear
 * `error` falla en silencio.
 *
 * El sitio más delicado: la actualización del placeholder DESPUÉS de
 * initiateOutboundCall(). Si `result.initiated` es true, YA se hizo una
 * llamada telefónica real -- no se puede tirar el error (Bull reintentaría
 * el job entero y volvería a llamar al mismo número). Si es false, no se
 * hizo ninguna llamada -- ahí sí es seguro tirar.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockBarePackage(name, exportsObj) {
    const full = require.resolve(name);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

// isWithinAllowedCallHours() usa la hora REAL (8-20hs local del tenant) --
// para que el test no sea sensible a la hora en que corre, se busca una
// zona horaria IANA válida (Etc/GMT+-N, con el signo invertido respecto
// al huso real) cuya hora local actual caiga dentro de esa ventana.
function pickAllowedTimezone() {
    for (let offset = -12; offset <= 12; offset++) {
        const zone = offset === 0 ? 'Etc/GMT' : (offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`);
        try {
            const hour = parseInt(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: zone }).format(new Date()), 10);
            if (hour >= 8 && hour < 20) return zone;
        } catch (_) { /* zona inválida, probar la siguiente */ }
    }
    return 'Etc/GMT'; // no debería llegar acá -- siempre hay alguna en rango
}
const ALLOWED_TZ = pickAllowedTimezone();

class FakeQueue {
    constructor(name) { this.name = name; this.processors = []; this.handlers = {}; }
    process(_concurrency, cb) { this.processors.push(cb); }
    on(event, fn) { this.handlers[event] = fn; }
    add() { return Promise.resolve({ id: 'fake' }); }
}

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (...args) => calls.push(args);
    return { calls, restore: () => { console.error = original; } };
}

/**
 * @param {Object} opts
 * @param {boolean} [opts.failUpdate] - si el .update() de dialer_call_log debe devolver error
 * @param {boolean} [opts.optedOut]
 * @param {boolean} [opts.callInitiated] - lo que devuelve initiateOutboundCall({initiated})
 */
function setup(opts = {}) {
    const updateCalls = [];
    const notifications = [];
    let queueInstance;

    mockBarePackage('bull', class extends FakeQueue {
        constructor(name) { super(name); queueInstance = this; }
    });

    const client = {
        from(table) {
            return {
                select: () => ({
                    eq: () => ({
                        maybeSingle: async () => table === 'business_settings'
                            ? ({ data: { timezone: ALLOWED_TZ }, error: null })
                            : ({ data: null, error: null })
                    })
                }),
                update: (patch) => {
                    const resolve = async () => {
                        updateCalls.push(patch);
                        return { data: null, error: opts.failUpdate ? PG_ERROR : null };
                    };
                    return { eq: () => resolve() };
                },
                insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'call-1' }, error: null }) }) })
            };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/optOutService.js', { isOptedOut: async () => !!opts.optedOut });
    mockModule('services/outboundDialerService.js', { initiateOutboundCall: async () => ({ initiated: !!opts.callInitiated, reason: opts.callInitiated ? null : 'no_answer' }) });
    mockModule('services/notificationService.js', { createNotification: (n) => notifications.push(n) });

    const svc = freshRequire('services/dialerQueueService.js');
    return { svc, updateCalls, notifications, getProcessor: () => queueInstance.processors[0] };
}

function fakeJob(data) {
    return { id: 'bulljob-dialer-1', data };
}

test('deferred por opt-out no verificable -- si ESE update falla, se loguea aparte y igual se tira el error original', async () => {
    const { updateCalls, getProcessor } = setup({ failUpdate: true });
    mockModule('services/optOutService.js', { isOptedOut: async () => { throw new Error('timeout verificando opt-out'); } });
    const freshSvc = freshRequire('services/dialerQueueService.js');
    const processor = getProcessor();

    const cap = captureConsoleError();
    let threw = null;
    try {
        await processor(fakeJob({ callId: 'call-1', tenantId: 't1', campaignId: 'c1', scriptType: 'sales', toPhone: '+5491100000000' }));
    } catch (e) {
        threw = e;
    } finally {
        cap.restore();
    }

    assert.ok(threw, 'debe seguir tirando el error original de opt-out (comportamiento sin cambios)');
    assert.match(threw.message, /timeout verificando opt-out/);
    assert.ok(updateCalls.some(p => p.status === 'deferred'), 'debe intentar escribir el status deferred');
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo de ESE update debía loguearse con detalle real');
});

test('skip por opt-out -- si el update de skipped falla, se tira (todavía no se llamó a nadie)', async () => {
    const { getProcessor } = setup({ optedOut: true, failUpdate: true });
    const processor = getProcessor();

    let threw = null;
    try {
        await processor(fakeJob({ callId: 'call-2', tenantId: 't1', campaignId: 'c1', scriptType: 'sales', toPhone: '+5491100000001' }));
    } catch (e) {
        threw = e;
    }

    assert.ok(threw, 'un fallo al marcar skipped debe tirar -- reintentar es seguro, no se llamó a nadie');
    assert.equal(threw.code, PG_ERROR.code);
});

test('llamada NO iniciada (initiated:false) -- si el update de failed falla, se tira (seguro reintentar)', async () => {
    const { getProcessor } = setup({ callInitiated: false, failUpdate: true });
    const processor = getProcessor();

    let threw = null;
    try {
        await processor(fakeJob({ callId: 'call-3', tenantId: 't1', campaignId: 'c1', scriptType: 'sales', toPhone: '+5491100000002' }));
    } catch (e) {
        threw = e;
    }

    assert.ok(threw, 'sin llamada real hecha, un fallo de escritura debe tirar para reintentar');
    assert.equal(threw.code, PG_ERROR.code);
});

test('llamada SÍ iniciada (initiated:true) -- si el update de skipped/superseded falla, NO se tira (evita llamar dos veces), se loguea y se notifica', async () => {
    const { notifications, getProcessor } = setup({ callInitiated: true, failUpdate: true });
    const processor = getProcessor();

    const cap = captureConsoleError();
    let threw = null;
    let result;
    try {
        result = await processor(fakeJob({ callId: 'call-4', tenantId: 't1', campaignId: 'c1', scriptType: 'sales', toPhone: '+5491100000003' }));
    } catch (e) {
        threw = e;
    } finally {
        cap.restore();
    }

    assert.equal(threw, null, 'NO debe tirar -- ya se hizo una llamada real, reintentar llamaría dos veces');
    assert.equal(result.initiated, true);
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debe loguearse con detalle real');
    const alertNotif = notifications.find(n => n.type === 'dialer_call_log_failed');
    assert.ok(alertNotif, 'debe notificar -- una llamada real sin registrar necesita ojos humanos');
});

test('llamada SÍ iniciada, update SIN error -- no loguea ni notifica nada (camino feliz intacto)', async () => {
    const { notifications, getProcessor } = setup({ callInitiated: true, failUpdate: false });
    const processor = getProcessor();

    const cap = captureConsoleError();
    let result;
    try {
        result = await processor(fakeJob({ callId: 'call-5', tenantId: 't1', campaignId: 'c1', scriptType: 'sales', toPhone: '+5491100000004' }));
    } finally {
        cap.restore();
    }

    assert.equal(result.initiated, true);
    assert.equal(cap.calls.length, 0);
    assert.equal(notifications.length, 0);
});

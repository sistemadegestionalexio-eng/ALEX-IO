/**
 * tests/campaignQueueServiceErrorHandling.test.js — A18, tanda 2 (18 nov
 * 2026).
 *
 * campaignQueueService.js tenía 7 escrituras a Supabase sin chequear
 * `error`. El cliente de Supabase no tira excepción ante un error de
 * Postgrest (RLS, columna faltante, constraint) -- devuelve
 * {data:null, error:{...}} normalmente, así que cualquier llamada que no
 * chequee `error` falla en silencio total.
 *
 * Tres categorías de fix, con criterios de seguridad distintos:
 * 1. Los 3 "skip" (opt-out / tope diario / template no configurado): si
 *    la escritura de 'skipped' falla, se tira -- reintentar es seguro
 *    porque no se le mandó nada al destinatario real.
 * 2. El update que marca 'sent' DESPUÉS de mandar el mensaje real: NO se
 *    puede tirar (Bull reintentaría y mandaría el mensaje DE NUEVO al
 *    destinatario real) -- se loguea fuerte + se notifica, nunca se
 *    reintenta solo.
 * 3. El update de 'deferred' (antes de un throw que YA existía) y el
 *    upsert de `campaigns` (progreso): se loguean/tiran según ya hacía
 *    el resto de la función.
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

// Captura el callback real pasado a campaignQueue.process(5, cb) para
// poder invocarlo directo con un job fake, sin tocar Redis.
class FakeQueue {
    constructor(name) { this.name = name; this.handlers = {}; this.processors = []; }
    process(_concurrency, cb) { this.processors.push(cb); }
    on(event, fn) { this.handlers[event] = fn; }
    add() { return Promise.resolve({ id: 'fake' }); }
}

/**
 * @param {Object} opts
 * @param {string} [opts.failUpdateTable] - tabla cuyo .update()/.upsert() debe devolver error
 * @param {(patch:Object)=>boolean} [opts.failWhen] - condición extra sobre el patch para decidir si ESTE update específico falla
 * @param {boolean} [opts.optedOut]
 * @param {boolean} [opts.dailyCapAllowed]
 * @param {boolean} [opts.isTemplate]
 * @param {boolean} [opts.hasReengagementTemplate]
 */
function setup(opts = {}) {
    const updateCalls = [];
    const notifications = [];
    let queueInstance;

    mockBarePackage('bull', class extends FakeQueue {
        constructor(name) { super(name); queueInstance = this; }
    });

    function makeUpdateChain(table, patch) {
        const shouldFail = opts.failUpdateTable === table && (!opts.failWhen || opts.failWhen(patch));
        const result = { data: null, error: shouldFail ? PG_ERROR : null };
        const resolve = async () => { updateCalls.push({ table, patch }); return result; };
        const chain = { eq: () => chain, in: () => resolve(), then: (res, rej) => resolve().then(res, rej) };
        return chain;
    }

    const client = {
        from(table) {
            return {
                select: () => ({
                    eq: () => ({
                        single: async () => ({ data: null, error: null }),
                        maybeSingle: async () => ({ data: table === 'campaigns' ? { status: 'running' } : null, error: null }),
                        then: (res) => res({ data: [{ status: 'sent' }], error: null }),
                        gte: () => Promise.resolve({ data: [], error: null })
                    }),
                    head: true
                }),
                update: (patch) => makeUpdateChain(table, patch),
                upsert: async (patch) => {
                    const shouldFail = opts.failUpdateTable === table;
                    updateCalls.push({ table, patch, upsert: true });
                    return { data: null, error: shouldFail ? PG_ERROR : null };
                }
            };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/whatsappSaas.js', { whatsappSockets: {} });
    mockModule('services/adapterFactory.js', {
        getAdapter: () => ({ sendMessage: async () => ({ ok: true }) })
    });
    mockModule('services/instanceLoader.js', {
        loadInstanceConfig: async () => ({ provider: opts.provider || 'baileys', companyName: 'Test Co' })
    });
    mockModule('services/followUpAgentService.js', {
        getTemplateConfig: async () => ({ reengagementTemplate: opts.hasReengagementTemplate === false ? null : 'tpl_x', language: 'es' }),
        buildTemplateComponents: () => []
    });
    mockModule('services/optOutService.js', {
        isOptedOut: async () => !!opts.optedOut
    });
    mockModule('services/redisService.js', {
        acquireLock: async () => true,
        releaseLock: async () => true
    });
    mockModule('services/notificationService.js', {
        createNotification: (n) => notifications.push(n)
    });

    const svc = freshRequire('services/campaignQueueService.js');
    return { svc, client, updateCalls, notifications, getProcessor: () => queueInstance.processors[0] };
}

function fakeJob(data, attemptsMade = 0, attempts = 3) {
    return { id: 'bulljob-1', data, attemptsMade, opts: { attempts } };
}

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (...args) => calls.push(args);
    return { calls, restore: () => { console.error = original; } };
}

test('deferred por opt-out no verificable -- si ESE update falla, se loguea aparte y igual se tira el error original', async () => {
    const { svc, updateCalls, getProcessor } = setup({ failUpdateTable: 'campaign_jobs', failWhen: (p) => p.status === 'deferred' });
    mockModule('services/optOutService.js', { isOptedOut: async () => { throw new Error('timeout verificando opt-out'); } });
    const freshSvc = freshRequire('services/campaignQueueService.js');
    const processor = getProcessor();

    const cap = captureConsoleError();
    let threw = null;
    try {
        await processor(fakeJob({ id: 'job1', tenantId: 't1', campaignId: 'c1', instanceId: 'i1', recipient: { phone: '5491100000000' }, message: 'hola' }));
    } catch (e) {
        threw = e;
    } finally {
        cap.restore();
    }

    assert.ok(threw, 'debe seguir tirando el error original de opt-out (comportamiento sin cambios)');
    assert.match(threw.message, /timeout verificando opt-out/);

    const deferredCall = updateCalls.find(c => c.table === 'campaign_jobs' && c.patch.status === 'deferred');
    assert.ok(deferredCall, 'debe intentar escribir el status deferred');
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo de ESE update debía loguearse con detalle real (antes desaparecía sin rastro)');
});

test('skip por opt-out -- si el update de skipped falla, se tira (reintentar es seguro, no se mandó nada)', async () => {
    const { updateCalls, getProcessor } = setup({ optedOut: true, failUpdateTable: 'campaign_jobs', failWhen: (p) => p.status === 'skipped' });
    const processor = getProcessor();

    let threw = null;
    try {
        await processor(fakeJob({ id: 'job2', tenantId: 't1', campaignId: 'c1', instanceId: 'i1', recipient: { phone: '5491100000001' }, message: 'hola' }));
    } catch (e) {
        threw = e;
    }

    assert.ok(threw, 'un fallo al marcar skipped debe tirar, no devolver éxito falso');
    assert.equal(threw.code, PG_ERROR.code);
});

test('skip por tope diario de Meta -- si el update de skipped falla, se tira', async () => {
    // El tope diario solo aplica a canales oficiales (Baileys no pasa por
    // ahí) -- instanceLoader por default devuelve 'baileys', hace falta
    // otro provider para entrar a esa rama. Importante: el override tiene
    // que pasar por setup() (opts.provider), NO re-mockear
    // services/instanceLoader.js después de llamar setup() -- a esa
    // altura campaignQueueService.js ya hizo
    // `const { loadInstanceConfig } = require('./instanceLoader')` y
    // quedó con la referencia vieja capturada para siempre.
    const { client, updateCalls, getProcessor } = setup({ failUpdateTable: 'campaign_jobs', failWhen: (p) => p.status === 'skipped', provider: 'ycloud' });

    // Forzar que el tope diario esté alcanzado: 200 (default) destinatarios
    // únicos ya contactados y el actual no es uno de ellos.
    const manyPhones = Array.from({ length: 200 }, (_, i) => ({ user_phone: `549110000${String(i).padStart(4, '0')}` }));
    const originalFrom = client.from.bind(client);
    client.from = (table) => {
        if (table === 'campaign_jobs') {
            return {
                select: () => ({
                    eq: () => ({
                        single: async () => ({ data: null, error: null }),
                        eq: () => ({
                            gte: () => Promise.resolve({ data: manyPhones, error: null })
                        }),
                        count: 0
                    }),
                    count: 0
                }),
                update: originalFrom('campaign_jobs').update
            };
        }
        return originalFrom(table);
    };

    const processor = getProcessor();
    let threw = null;
    try {
        await processor(fakeJob({ id: 'job3', tenantId: 't1', campaignId: 'c1', instanceId: 'i1', recipient: { phone: '5491199999999' }, message: 'hola' }));
    } catch (e) {
        threw = e;
    }

    assert.ok(threw, 'un fallo al marcar skipped por tope diario debe tirar');
    assert.equal(threw.code, PG_ERROR.code);
});

test('mensaje ENVIADO pero falla el update a sent -- NO se tira (evita reenviar), se loguea fuerte y se notifica', async () => {
    const { updateCalls, notifications, getProcessor } = setup({ failUpdateTable: 'campaign_jobs', failWhen: (p) => p.status === 'sent' });
    const processor = getProcessor();

    const cap = captureConsoleError();
    let threw = null;
    let result;
    try {
        result = await processor(fakeJob({ id: 'job4', tenantId: 't1', campaignId: 'c1', instanceId: 'i1', recipient: { phone: '5491100000002' }, message: 'hola' }));
    } catch (e) {
        threw = e;
    } finally {
        cap.restore();
    }

    assert.equal(threw, null, 'NO debe tirar -- el mensaje ya se mandó de verdad, reintentar lo duplicaría');
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debe loguearse con detalle real');
    // Puede haber una segunda notificación de 'campaign_finished' (lógica
    // ya existente de updateCampaignProgress, no relacionada con este fix)
    // -- lo que importa acá es que la de log-fallido SÍ esté.
    const alertNotif = notifications.find(n => n.type === 'campaign_job_log_failed');
    assert.ok(alertNotif, 'debe notificar -- un envío sin registrar necesita ojos humanos');
});

test('último intento fallido -- si el update a failed falla, se loguea (CP5 lo reconcilia igual via el evento failed de Bull)', async () => {
    const { updateCalls, getProcessor } = setup({ failUpdateTable: 'campaign_jobs', failWhen: (p) => p.status === 'failed' });
    mockModule('services/adapterFactory.js', { getAdapter: () => ({ sendMessage: async () => { throw new Error('ENOTFOUND'); } }) });
    const freshSvc = freshRequire('services/campaignQueueService.js');
    const processor = getProcessor();

    const cap = captureConsoleError();
    let threw = null;
    try {
        await processor(fakeJob({ id: 'job5', tenantId: 't1', campaignId: 'c1', instanceId: 'i1', recipient: { phone: '5491100000003' }, message: 'hola' }, 2, 3));
    } catch (e) {
        threw = e;
    } finally {
        cap.restore();
    }

    assert.ok(threw, 'debe seguir tirando ENOTFOUND para que Bull dispare el evento failed (comportamiento sin cambios)');
    assert.match(threw.message, /ENOTFOUND/);
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo al marcar failed debía loguearse con detalle real');
});

test('updateCampaignProgress -- si el upsert de campaigns falla, se loguea via el catch existente y NO revienta el job exitoso', async () => {
    // Solo el upsert de `campaigns` falla -- el update de campaign_jobs a
    // 'sent' sale bien, así que esto ejercita updateCampaignProgress()
    // (llamada desde el finally del processor) de forma aislada.
    const { getProcessor } = setup({ failUpdateTable: 'campaigns' });
    const processor = getProcessor();

    const cap = captureConsoleError();
    let threw = null;
    try {
        await processor(fakeJob({ id: 'job6', tenantId: 't1', campaignId: 'c1', instanceId: 'i1', recipient: { phone: '5491100000004' }, message: 'hola' }));
    } catch (e) {
        threw = e;
    } finally {
        cap.restore();
    }

    assert.equal(threw, null, 'un fallo en el upsert de progreso no debe tirar hacia el job (ya tiene su propio catch)');
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo del upsert de campaigns debía loguearse con detalle real (antes se descartaba sin chequear error)');
});

// ── computeAntiBanDelay -- encontrado al reconciliar el guard test (no ──
// estaba en el audit original, ni en el conteo original de 7 de tanda 2) ──

test('computeAntiBanDelay -- falla el update de warmup_messages_sent: se loguea con detalle real, no revienta el delay (fire-and-forget)', async () => {
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => ({
                select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: table === 'business_settings' ? { campaign_delay_config: { coldLineMode: true } } : { warmup_messages_sent: 3 }, error: null }) }) }),
                update: () => ({ eq: async () => ({ data: null, error: table === 'whatsapp_sessions' ? PG_ERROR : null }) })
            })
        },
        supabase: null
    });
    mockBarePackage('bull', FakeQueue);
    mockModule('services/whatsappSaas.js', { whatsappSockets: new Map() });
    mockModule('services/adapterFactory.js', { getAdapter: () => null });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => null });
    mockModule('services/followUpAgentService.js', { getTemplateConfig: async () => null, buildTemplateComponents: () => [] });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/redisService.js', { redis: null, isRedisEnabled: false, acquireLock: async () => true, releaseLock: async () => {} });
    mockModule('services/notificationService.js', { createNotification: async () => {} });

    const { computeAntiBanDelay } = freshRequire('services/campaignQueueService.js');

    const cap = captureConsoleError();
    let delayMs;
    try {
        delayMs = await computeAntiBanDelay({ tenantId: 't1', instanceId: 'i1' });
        // setImmediate es fire-and-forget -- darle una vuelta al event loop
        // para que el catch interno corra antes de inspeccionar los logs.
        await new Promise(r => setImmediate(r));
    } finally {
        cap.restore();
    }

    assert.equal(typeof delayMs, 'number', 'el delay se calcula igual, el fallo del contador no debe romper el flujo real');
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo al incrementar warmup_messages_sent debía loguearse con detalle real (antes desaparecía)');
});

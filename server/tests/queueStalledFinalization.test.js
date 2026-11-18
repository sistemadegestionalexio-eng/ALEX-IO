/**
 * tests/queueStalledFinalization.test.js — CP5 (17 nov 2026).
 *
 * Un job de campaignQueue/dialerQueue que muere antes de llegar a un
 * status final (el 'deferred' de CP1, o cualquier throw temprano del
 * processor) agotaba los reintentos de Bull y la fila quedaba sin estado
 * final para siempre -- puerta real al duplicado de CP2 si un reinicio
 * del worker vuelve a tomar ese job (Bull reencola los 'stalled').
 *
 * Corre offline: 'bull' y todos los módulos externos se mockean vía
 * require.cache ANTES de requerir los módulos bajo prueba, mismo patrón
 * que tests/dialerSecurity.test.js. Sin esto, requerir el módulo real
 * intentaría conectar a Redis y arrastraría whatsappSaas.js completo.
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

// ── Fake Bull: solo captura los handlers .on('failed'/'stalled') por
// cola -- nunca toca Redis. .process()/.add() son no-op: no es lo que
// este test ejercita (eso ya corre en producción; acá se prueba la
// finalización cuando Bull se rinde). ──
class FakeQueue {
    constructor(name) { this.name = name; this.handlers = {}; }
    process() {}
    on(event, fn) { this.handlers[event] = fn; }
    add() { return Promise.resolve({ id: 'fake' }); }
}
mockBarePackage('bull', FakeQueue);

// ── Fake Supabase: solo soporta el chain real que usan las funciones de
// finalización -- from(table).update(patch).eq('id', id).in('status', [...]) ──
function makeTrackingClient(rowsByTable) {
    const updateCalls = [];
    function from(table) {
        return {
            // Soporte mínimo para que updateCampaignProgress() (llamada
            // desde el handler de campaignQueue) no tire ruido en el log --
            // no es lo que este test verifica, alcanza con que no rompa.
            select() {
                return {
                    eq() {
                        return {
                            maybeSingle() { return Promise.resolve({ data: null, error: null }); },
                            then(onF, onR) { return Promise.resolve({ data: [], error: null }).then(onF, onR); }
                        };
                    }
                };
            },
            upsert() { return Promise.resolve({ data: null, error: null }); },
            update(patch) {
                return {
                    eq(idKey, idVal) {
                        return {
                            in(statusKey, allowed) {
                                const row = (rowsByTable[table] || []).find(r => r.id === idVal);
                                const applied = !!row && allowed.includes(row[statusKey]);
                                if (applied) Object.assign(row, patch);
                                updateCalls.push({ table, patch, idVal, allowed, applied, rowStatusBefore: row?.[statusKey] });
                                return Promise.resolve({ error: null });
                            }
                        };
                    }
                };
            }
        };
    }
    return { client: { from }, updateCalls };
}

test('CP5: campaignQueue -- attempts agotados finaliza el job como failed', async () => {
    const rows = { campaign_jobs: [{ id: 'job1', status: 'deferred' }] };
    const { client, updateCalls } = makeTrackingClient(rows);

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/whatsappSaas.js', { whatsappSockets: {} });
    mockModule('services/adapterFactory.js', { getAdapter: async () => null });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => null });
    mockModule('services/followUpAgentService.js', { getTemplateConfig: async () => ({}), buildTemplateComponents: () => [] });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/redisService.js', { redis: null, acquireLock: async () => true, releaseLock: async () => {} });
    mockModule('services/notificationService.js', { createNotification: () => {} });

    const { campaignQueue } = freshRequire('services/campaignQueueService.js');
    const failedHandler = campaignQueue.handlers.failed;
    assert.ok(typeof failedHandler === 'function', 'debe registrar un handler de failed');

    const job = { data: { id: 'job1', campaignId: 'camp1', tenantId: 'tenantA' }, attemptsMade: 3, opts: { attempts: 3 } };
    await failedHandler(job, new Error('ECONNRESET'));

    const call = updateCalls.find(c => c.table === 'campaign_jobs');
    assert.ok(call, 'debe intentar actualizar campaign_jobs');
    assert.equal(call.applied, true, 'el guard .in(pending/deferred) debe permitir la escritura');
    assert.equal(rows.campaign_jobs[0].status, 'failed');
    assert.match(rows.campaign_jobs[0].error_message, /Reintentos agotados/);
});

test('CP5: campaignQueue -- job stalled más veces que el límite finaliza aunque attemptsMade sea bajo', async () => {
    const rows = { campaign_jobs: [{ id: 'job2', status: 'pending' }] };
    const { client, updateCalls } = makeTrackingClient(rows);

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/whatsappSaas.js', { whatsappSockets: {} });
    mockModule('services/adapterFactory.js', { getAdapter: async () => null });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => null });
    mockModule('services/followUpAgentService.js', { getTemplateConfig: async () => ({}), buildTemplateComponents: () => [] });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/redisService.js', { redis: null, acquireLock: async () => true, releaseLock: async () => {} });
    mockModule('services/notificationService.js', { createNotification: () => {} });

    const { campaignQueue } = freshRequire('services/campaignQueueService.js');
    const failedHandler = campaignQueue.handlers.failed;

    // Bull emite esto directo desde moveUnlockedJobsToWait cuando supera
    // maxStalledCount -- NUNCA pasa por attemptsMade (confirmado contra
    // node_modules/bull/lib/commands/moveStalledJobsToWait-7.lua).
    const job = { data: { id: 'job2', campaignId: 'camp1', tenantId: 'tenantA' }, attemptsMade: 1, opts: { attempts: 3 } };
    await failedHandler(job, new Error('job stalled more than allowable limit'));

    assert.equal(rows.campaign_jobs[0].status, 'failed');
    assert.match(rows.campaign_jobs[0].error_message, /mitad de proceso/);
});

test('CP5: campaignQueue -- NO finaliza si todavía quedan reintentos (Bull va a reintentar solo)', async () => {
    const rows = { campaign_jobs: [{ id: 'job3', status: 'pending' }] };
    const { client, updateCalls } = makeTrackingClient(rows);

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/whatsappSaas.js', { whatsappSockets: {} });
    mockModule('services/adapterFactory.js', { getAdapter: async () => null });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => null });
    mockModule('services/followUpAgentService.js', { getTemplateConfig: async () => ({}), buildTemplateComponents: () => [] });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/redisService.js', { redis: null, acquireLock: async () => true, releaseLock: async () => {} });
    mockModule('services/notificationService.js', { createNotification: () => {} });

    const { campaignQueue } = freshRequire('services/campaignQueueService.js');
    const failedHandler = campaignQueue.handlers.failed;

    const job = { data: { id: 'job3', campaignId: 'camp1', tenantId: 'tenantA' }, attemptsMade: 1, opts: { attempts: 3 } };
    await failedHandler(job, new Error('ETIMEDOUT -- fallo transitorio, todavía quedan intentos'));

    assert.equal(updateCalls.length, 0, 'no debe tocar la fila -- Bull todavía va a reintentar');
    assert.equal(rows.campaign_jobs[0].status, 'pending');
});

test('CP5: campaignQueue -- nunca pisa un estado final real (sent)', async () => {
    const rows = { campaign_jobs: [{ id: 'job4', status: 'sent', error_message: null }] };
    const { client, updateCalls } = makeTrackingClient(rows);

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/whatsappSaas.js', { whatsappSockets: {} });
    mockModule('services/adapterFactory.js', { getAdapter: async () => null });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => null });
    mockModule('services/followUpAgentService.js', { getTemplateConfig: async () => ({}), buildTemplateComponents: () => [] });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/redisService.js', { redis: null, acquireLock: async () => true, releaseLock: async () => {} });
    mockModule('services/notificationService.js', { createNotification: () => {} });

    const { campaignQueue } = freshRequire('services/campaignQueueService.js');
    const failedHandler = campaignQueue.handlers.failed;

    // Caso borde: el mensaje SÍ se mandó (status ya es 'sent' en la base)
    // pero por lo que sea Bull igual emite 'failed' (ej. el write de
    // 'sent' ganó la carrera justo antes de que el proceso muriera).
    const job = { data: { id: 'job4', campaignId: 'camp1', tenantId: 'tenantA' }, attemptsMade: 3, opts: { attempts: 3 } };
    await failedHandler(job, new Error('ECONNRESET'));

    const call = updateCalls.find(c => c.table === 'campaign_jobs');
    assert.equal(call.applied, false, 'el guard .in(pending/deferred) no debe dejar pisar sent');
    assert.equal(rows.campaign_jobs[0].status, 'sent', 'sent no se toca');
});

test('CP5: dialerQueue -- attempts agotados finaliza la fila como failed', async () => {
    const rows = { dialer_call_log: [{ id: 'call1', status: 'deferred' }] };
    const { client, updateCalls } = makeTrackingClient(rows);

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/outboundDialerService.js', { initiateOutboundCall: async () => ({ initiated: false }) });

    const { dialerQueue } = freshRequire('services/dialerQueueService.js');
    const failedHandler = dialerQueue.handlers.failed;
    assert.ok(typeof failedHandler === 'function');

    const job = { data: { callId: 'call1', tenantId: 'tenantA' }, attemptsMade: 2, opts: { attempts: 2 } };
    await failedHandler(job, new Error('Telnyx timeout'));

    assert.equal(rows.dialer_call_log[0].status, 'failed');
    assert.equal(rows.dialer_call_log[0].outcome.reason, 'retries_exhausted');
});

test('CP5: dialerQueue -- stalled finaliza aunque no se agotaron los attempts', async () => {
    const rows = { dialer_call_log: [{ id: 'call2', status: 'pending' }] };
    const { client } = makeTrackingClient(rows);

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/optOutService.js', { isOptedOut: async () => false });
    mockModule('services/outboundDialerService.js', { initiateOutboundCall: async () => ({ initiated: false }) });

    const { dialerQueue } = freshRequire('services/dialerQueueService.js');
    const failedHandler = dialerQueue.handlers.failed;

    const job = { data: { callId: 'call2', tenantId: 'tenantA' }, attemptsMade: 1, opts: { attempts: 2 } };
    await failedHandler(job, new Error('job stalled more than allowable limit'));

    assert.equal(rows.dialer_call_log[0].status, 'failed');
    assert.equal(rows.dialer_call_log[0].outcome.reason, 'worker_stalled');
});

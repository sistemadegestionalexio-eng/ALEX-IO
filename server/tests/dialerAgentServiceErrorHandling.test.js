/**
 * tests/dialerAgentServiceErrorHandling.test.js — A18, tanda 1 (18 nov 2026,
 * ampliado tras el verdict del dueño).
 *
 * executeDialerTool() (services/dialerAgentService.js) tiene 4 escrituras
 * que corren en medio de una llamada de voz en curso -- no se tiran hacia
 * arriba a propósito (no deben cortar la llamada), pero antes desaparecían
 * en silencio total (sin log, sin rastro). Ahora: (1) se loguean con
 * detalle real (message/code/details/hint), y (2) el verdict agregó un
 * segundo requisito -- "esos 4 errores tienen que verse en algún contador;
 * si no, el dialer deriva en silencio" -- se enganchan a
 * observability.js's trackEvent(), el mismo contador/alerta real que ya
 * usa el resto del proyecto (dispara sendAlert() si la tasa de error pasa
 * el 50% en las últimas 10 llamadas).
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

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (label, detail) => calls.push({ label, detail });
    return { calls, restore: () => { console.error = original; } };
}

function setupMocks({ failTable, failOnUpdate = true } = {}) {
    const trackEventCalls = [];
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => ({
                update: () => ({
                    eq: (...args) => {
                        // collections_accounts chainea .eq().eq(); dialer_call_log solo .eq()
                        const resolve = async () => ({ data: null, error: (failOnUpdate && table === failTable) ? PG_ERROR : null });
                        const chain = { eq: resolve };
                        chain.then = (res, rej) => resolve().then(res, rej); // soporta await directo sin segundo .eq()
                        return chain;
                    }
                })
            })
        },
        supabase: null
    });
    mockModule('utils/agentActionLog.js', { logAgentAction: () => {} });
    // observability.js registra un cron.schedule() a nivel de módulo --
    // requerirlo de verdad acá cuelga el test runner (mismo motivo que en
    // aiCostTracker.js). Se mockea con un spy para verificar el contador.
    mockModule('services/observability.js', {
        trackEvent: (event) => trackEventCalls.push(event)
    });
    return { trackEventCalls };
}

test('record_payment_commitment -- falla el update de collections_accounts: se loguea con detalle real, cuenta en observability, y NO corta la llamada', async () => {
    const { trackEventCalls } = setupMocks({ failTable: 'collections_accounts' });
    const { executeDialerTool } = freshRequire('services/dialerAgentService.js');

    const cap = captureConsoleError();
    let result;
    try {
        result = await executeDialerTool('record_payment_commitment', { amount: 150, commitment_date: '2026-12-01' }, {
            tenantId: 'tenant-1', callLogId: null, leadId: null, collectionsAccountId: 'acc-1', scriptType: 'collections'
        });
    } finally {
        cap.restore();
    }

    // No debe tirar -- la llamada sigue, la tool devuelve su resultado normal.
    assert.equal(result.recorded, true);

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del update de collections_accounts debía loguearse con detalle real (antes desaparecía)');

    assert.equal(trackEventCalls.length, 1, 'debe contar el error en observability.trackEvent, no solo loguearlo');
    assert.equal(trackEventCalls[0].channel, 'dialer');
    assert.equal(trackEventCalls[0].status, 'error');
    assert.equal(trackEventCalls[0].tenant_id, 'tenant-1');
});

test('record_payment_commitment -- falla el update de outcome en dialer_call_log: se loguea, cuenta, y NO corta la llamada', async () => {
    const { trackEventCalls } = setupMocks({ failTable: 'dialer_call_log' });
    const { executeDialerTool } = freshRequire('services/dialerAgentService.js');

    const cap = captureConsoleError();
    let result;
    try {
        result = await executeDialerTool('record_payment_commitment', { amount: 200, commitment_date: '2026-12-05' }, {
            tenantId: 'tenant-2', callLogId: 'call-1', leadId: null, collectionsAccountId: null, scriptType: 'collections'
        });
    } finally {
        cap.restore();
    }

    assert.equal(result.recorded, true);
    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del outcome payment_commitment debía loguearse con detalle real');
    assert.equal(trackEventCalls.length, 1);
    assert.equal(trackEventCalls[0].tenant_id, 'tenant-2');
});

test('record_sale_outcome -- falla el update de dialer_call_log: se loguea, cuenta, y la tool igual devuelve su resultado', async () => {
    const { trackEventCalls } = setupMocks({ failTable: 'dialer_call_log' });
    mockModule('services/leadProcessor.js', { processLeadAsync: async () => {} });
    const { executeDialerTool } = freshRequire('services/dialerAgentService.js');

    const cap = captureConsoleError();
    let result;
    try {
        result = await executeDialerTool('record_sale_outcome', { qualified: true, closed: false, next_step: 'llamar mañana' }, {
            tenantId: 'tenant-3', callLogId: 'call-2', leadId: null, scriptType: 'sales'
        });
    } finally {
        cap.restore();
    }

    assert.equal(result.recorded, true);
    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del outcome sale_outcome debía loguearse con detalle real');
    assert.equal(trackEventCalls.length, 1);
    assert.equal(trackEventCalls[0].tenant_id, 'tenant-3');
});

test('transfer_to_human -- falla el update de transferred_to_human: se loguea, cuenta, y la transferencia igual se reporta', async () => {
    const { trackEventCalls } = setupMocks({ failTable: 'dialer_call_log' });
    mockModule('services/dialerCallCenterService.js', {
        pickAvailableHumanAgent: async () => ({ name: 'Agente 1', phone_number: '+5491111111111' })
    });
    const { executeDialerTool } = freshRequire('services/dialerAgentService.js');

    // transfer_to_human exige score >= 60 (scoringService.js) para
    // calificar -- historial verificado a mano contra scoreLead() para
    // dar exactamente 60 (urgencia + dolor + intención alta + intención
    // media + datos personales + engagement máximo), no un texto al azar
    // que podría no alcanzar el umbral y dejar este test sin probar nada.
    const history = [
        { role: 'user', content: 'Es urgente, no damos abasto con la demanda' },
        { role: 'user', content: 'Quiero comprar ahora' },
        { role: 'user', content: 'Necesito un presupuesto para el plan' },
        { role: 'user', content: 'Mi nombre es Juan' },
        { role: 'user', content: 'Mi email es juan@test.com' }
    ];

    const cap = captureConsoleError();
    let result;
    try {
        result = await executeDialerTool('transfer_to_human', { reason: 'cliente calificado' }, {
            tenantId: 'tenant-4', callLogId: 'call-3', scriptType: 'sales', history
        });
    } finally {
        cap.restore();
    }

    assert.equal(result.transfer_requested, true, 'el historial está calibrado para calificar (score 60) -- si esto falla, revisar scoringService.js, no este test');

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error de transferred_to_human debía loguearse con detalle real');
    assert.equal(trackEventCalls.length, 1);
    assert.equal(trackEventCalls[0].tenant_id, 'tenant-4');
});

/**
 * tests/dialerAgentServiceErrorHandling.test.js — A18, tanda 1 (18 nov 2026).
 *
 * executeDialerTool('record_payment_commitment', ...) (services/dialerAgentService.js)
 * actualizaba collections_accounts con el monto comprometido durante una
 * llamada real de cobranza, sin chequear `error`. Corre en medio de una
 * llamada de voz en curso -- no se tira hacia arriba (no debe cortar la
 * llamada), pero ahora sí se loguea con detalle real en vez de
 * desaparecer.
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

test('record_payment_commitment -- falla el update de collections_accounts: se loguea con detalle real y NO corta la llamada', async () => {
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => ({
                update: (row) => ({
                    eq: () => ({
                        eq: async () => ({ data: null, error: table === 'collections_accounts' ? PG_ERROR : null })
                    })
                })
            })
        },
        supabase: null
    });
    mockModule('utils/agentActionLog.js', { logAgentAction: () => {} });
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
});

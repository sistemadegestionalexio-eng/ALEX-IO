/**
 * tests/dialerRoutesCampaignConsentErrorHandling.test.js — A18, tanda 2
 * (18 nov 2026).
 *
 * POST /api/saas/dialer/campaigns/sales (routes/saas/dialerRoutes.js) --
 * el upsert de `leads` que registra el consentimiento real ("nunca se
 * llama sin este registro", según su propio comentario) nunca chequeaba
 * `error`. Si fallaba en silencio, el código seguía igual y llamaba a
 * enqueueCall() sin haber registrado el consentimiento de verdad. Ahora,
 * si falla, se salta la fila (mismo patrón que la ruta hermana
 * /campaigns/collections).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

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

function setup({ leadUpsertError = null } = {}) {
    const enqueueCalls = [];
    const client = {
        from(table) {
            return {
                upsert: () => ({
                    select: () => ({
                        single: async () => ({ data: leadUpsertError ? null : { id: 'lead-1' }, error: leadUpsertError })
                    })
                })
            };
        }
    };

    mockModule('middleware/auth.js', { requireTenantOwner: (req, res, next) => next() });
    mockModule('services/addonAccess.js', { hasAddon: async () => true });
    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client });
    mockModule('services/dialerQueueService.js', { enqueueCall: async (args) => { enqueueCalls.push(args); return { enqueued: true, callId: 'call-1' }; } });
    mockModule('services/paymentReminderService.js', { schedulePaymentReminders: async () => {} });
    mockModule('services/whatsapp/instanceOwnership.js', { verifyInstanceOwnership: async () => true });

    const router = freshRequire('routes/saas/dialerRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: 'tenant-1' }; next(); });
    app.use('/api/saas/dialer', router);
    return { app, enqueueCalls };
}

async function postSalesCampaign(app, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/saas/dialer/campaigns/sales`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const resBody = await res.json().catch(() => null);
        return { status: res.status, body: resBody };
    } finally {
        server.close();
    }
}

test('consentimiento registrado OK -- enqueueCall se llama con el leadId real (camino feliz intacto)', async () => {
    const { app, enqueueCalls } = setup({ leadUpsertError: null });
    const { status, body } = await postSalesCampaign(app, {
        campaignId: 'camp-1',
        rows: [{ phone: '+5491100000000', name: 'Juan', consentSource: 'web_form' }]
    });

    assert.equal(status, 200);
    assert.equal(body.enqueued, 1);
    assert.equal(body.errors.length, 0);
    assert.equal(enqueueCalls[0].leadId, 'lead-1');
});

test('falla el upsert de consentimiento -- NO se llama a enqueueCall (no se llama sin consentimiento registrado), la fila queda en errors', async () => {
    const { app, enqueueCalls } = setup({ leadUpsertError: PG_ERROR });
    const { status, body } = await postSalesCampaign(app, {
        campaignId: 'camp-2',
        rows: [{ phone: '+5491100000001', name: 'Ana', consentSource: 'web_form' }]
    });

    assert.equal(status, 200);
    assert.equal(body.enqueued, 0, 'no debe contar como encolado -- el consentimiento no quedó registrado');
    assert.equal(enqueueCalls.length, 0, 'enqueueCall NUNCA debe llamarse si el registro de consentimiento falló');
    assert.equal(body.errors.length, 1);
    assert.equal(body.errors[0].reason, 'consent_record_failed');
});

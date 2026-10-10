/**
 * tests/dialerSecurity.test.js — auditoría 43277ea, bug #2.
 *
 * POST /api/saas/dialer/campaigns/collections aceptaba row.instanceId del
 * body sin verificar que perteneciera al tenant autenticado --
 * paymentReminderService.js usaba ese instance_id para mandar el recordatorio
 * de cobranza, permitiendo enviar WhatsApps desde el bot de otro negocio.
 *
 * Corre offline: todos los módulos externos se mockean vía require.cache
 * ANTES de requerir los módulos bajo prueba, mismo patrón que
 * tests/line.webhook.test.js / tests/studentAiProviders.test.js.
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

// ── Estado compartido de los mocks ──────────────────────────────────────
const state = {
    ownedInstanceIds: new Set(['instance_owned_by_tenant_a']),
    insertedAccounts: [],
    enqueuedCalls: [],
    scheduledReminders: []
};

function resetState() {
    state.insertedAccounts = [];
    state.enqueuedCalls = [];
    state.scheduledReminders = [];
}

function makeBuilder(table) {
    const ctx = { table, op: 'select', filters: [] };
    const b = {
        select() { return b; },
        eq(k, v) { ctx.filters.push([k, v]); return b; },
        maybeSingle() { return Promise.resolve({ data: null, error: null }); },
        insert(row) {
            ctx.op = 'insert';
            if (table === 'collections_accounts') {
                const account = { id: `acct_${state.insertedAccounts.length + 1}`, ...row };
                state.insertedAccounts.push(account);
                return {
                    select() {
                        return { single() { return Promise.resolve({ data: account, error: null }); } };
                    }
                };
            }
            return { select() { return { single() { return Promise.resolve({ data: null, error: null }); } }; } };
        },
        then(onF, onR) { return Promise.resolve({ data: null, error: null }).then(onF, onR); }
    };
    return b;
}

mockModule('services/supabaseClient.js', {
    supabase: { from: makeBuilder },
    supabaseAdmin: { from: makeBuilder },
    isSupabaseEnabled: true
});
mockModule('middleware/auth.js', {
    requireTenantOwner: (req, res, next) => next(),
    authenticateTenant: (req, res, next) => next(),
    getJwtSecret: () => 'test-secret'
});
mockModule('services/addonAccess.js', {
    hasAddon: async () => true
});
mockModule('services/dialerQueueService.js', {
    enqueueCall: async (args) => {
        state.enqueuedCalls.push(args);
        return { enqueued: true };
    }
});
mockModule('services/paymentReminderService.js', {
    schedulePaymentReminders: async (...args) => {
        state.scheduledReminders.push(args);
    }
});
mockModule('services/whatsapp/instanceOwnership.js', {
    verifyInstanceOwnership: async (instanceId, tenantId) => {
        // Solo 'tenant_a' es dueño de 'instance_owned_by_tenant_a' -- cualquier
        // otro tenant pidiendo ese instanceId (o uno inexistente) no es dueño.
        return instanceId === 'instance_owned_by_tenant_a' && tenantId === 'tenant_a';
    }
});

const dialerRouter = freshRequire('routes/saas/dialerRoutes.js');

function buildApp(tenantId) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: tenantId, role: 'OWNER' }; next(); });
    app.use('/dialer', dialerRouter);
    return app;
}

async function postJson(app, path, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

test.beforeEach(resetState);

test('POST /campaigns/collections rechaza un instanceId de otro tenant -- no inserta, no encola, no agenda recordatorios', async () => {
    const app = buildApp('tenant_b'); // tenant_b NO es dueño de 'instance_owned_by_tenant_a'
    const { status, body } = await postJson(app, '/dialer/campaigns/collections', {
        campaignId: 'camp_1',
        rows: [{ debtorName: 'Juan', phone: '+5491112345678', amountDue: 100, dueDate: '2026-12-01', instanceId: 'instance_owned_by_tenant_a' }]
    });

    assert.equal(status, 200);
    assert.equal(body.enqueued, 0);
    assert.equal(body.errors.length, 1);
    assert.equal(body.errors[0].reason, 'instance_not_owned');
    assert.equal(state.insertedAccounts.length, 0, 'no debe insertar la cuenta de cobranza con un instanceId ajeno');
    assert.equal(state.enqueuedCalls.length, 0, 'no debe encolar la llamada');
    assert.equal(state.scheduledReminders.length, 0, 'no debe agendar recordatorios de pago');
});

test('POST /campaigns/collections acepta un instanceId del propio tenant -- inserta, encola y agenda recordatorios', async () => {
    const app = buildApp('tenant_a'); // tenant_a SÍ es dueño de 'instance_owned_by_tenant_a'
    const { status, body } = await postJson(app, '/dialer/campaigns/collections', {
        campaignId: 'camp_1',
        rows: [{ debtorName: 'Juan', phone: '+5491112345678', amountDue: 100, dueDate: '2026-12-01', instanceId: 'instance_owned_by_tenant_a' }]
    });

    assert.equal(status, 200);
    assert.equal(body.enqueued, 1);
    assert.equal(body.errors.length, 0);
    assert.equal(state.insertedAccounts.length, 1);
    assert.equal(state.enqueuedCalls.length, 1);
    assert.equal(state.scheduledReminders.length, 1);
});

test('POST /campaigns/collections sin instanceId sigue funcionando (no es obligatorio)', async () => {
    const app = buildApp('tenant_a');
    const { status, body } = await postJson(app, '/dialer/campaigns/collections', {
        campaignId: 'camp_1',
        rows: [{ debtorName: 'Ana', phone: '+5491199998888', amountDue: 50 }]
    });

    assert.equal(status, 200);
    assert.equal(body.enqueued, 1);
    assert.equal(body.errors.length, 0);
    assert.equal(state.insertedAccounts.length, 1);
    assert.equal(state.insertedAccounts[0].instance_id, null);
});

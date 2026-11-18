/**
 * tests/mercadopagoWebhookErrorHandling.test.js — A18, tanda 1 (18 nov 2026).
 *
 * Mismo bug que stripeWebhook.js: ninguna de las ~10 escrituras de
 * processPayment()/processSubscription() (routes/mercadopagoWebhook.js)
 * chequeaba `error`. Cada test fuerza el error de UNA escritura puntual
 * (vía el mock de supabaseAdmin) e invoca la función real (expuesta como
 * __testables), mockeando axios para simular la respuesta de la API de
 * MercadoPago sin red real.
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

function mockAxiosGet(responseData) {
    const axiosPath = require.resolve('axios');
    require.cache[axiosPath] = {
        id: axiosPath, filename: axiosPath, loaded: true,
        exports: { get: async () => ({ data: responseData }) }
    };
}

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

/**
 * @param {string} failTable
 * @param {string} failOp - 'insert' | 'update' | 'upsert'
 * @param {object} failError
 * @param {object} [opts]
 * @param {object} [opts.existingPayment] - fixture para payments.select().eq().single() (idempotencia)
 * @param {object} [opts.usersFixture]
 * @param {object} [opts.businessSettingsFixture]
 * @param {object} [opts.subscriptionsFixture]
 */
function buildSupabaseAdminMock(failTable, failOp, failError, opts = {}) {
    const calls = [];
    function shouldFail(table, op) { return table === failTable && op === failOp; }

    const supabaseAdmin = {
        from(table) {
            return {
                insert: async (row) => {
                    calls.push({ table, op: 'insert', row });
                    return { data: null, error: shouldFail(table, 'insert') ? failError : null };
                },
                update: (row) => ({
                    eq: async (col, val) => {
                        calls.push({ table, op: 'update', row, col, val });
                        return { data: null, error: shouldFail(table, 'update') ? failError : null };
                    }
                }),
                upsert: async (row, upsertOpts) => {
                    calls.push({ table, op: 'upsert', row, opts: upsertOpts });
                    return { data: null, error: shouldFail(table, 'upsert') ? failError : null };
                },
                select: () => ({
                    eq: () => ({
                        single: async () => {
                            if (table === 'payments') return { data: opts.existingPayment ?? null, error: null };
                            if (table === 'users') return { data: opts.usersFixture ?? { campaign_credits_balance: 5 }, error: null };
                            if (table === 'subscriptions') return { data: opts.subscriptionsFixture ?? null, error: null };
                            return { data: null, error: null };
                        },
                        maybeSingle: async () => ({ data: opts.businessSettingsFixture ?? { closer_paid_campaign_credits: 0 }, error: null })
                    })
                })
            };
        },
        rpc: async () => ({ data: true, error: null })
    };
    return { supabaseAdmin, calls };
}

function loadWebhook(mock) {
    mockModule('services/supabaseClient.js', { supabaseAdmin: mock.supabaseAdmin });
    mockModule('services/commissionEngine.js', {
        markReferralConverted: async () => {},
        generateCommission: async () => {},
        handleChurn: async () => {}
    });
    return freshRequire('routes/mercadopagoWebhook.js');
}

async function assertLoggedNotThrown(fn, consoleCalls) {
    // processPayment/processSubscription atrapan su propio error con un
    // try/catch -- no rechazan la promesa, pero el catch de afuera debe
    // loguear el error real (antes: nada, o solo .message).
    await fn();
    assert.equal(consoleCalls.length, 1, 'el error debía loguearse exactamente una vez');
    assert.equal(consoleCalls[0].code, PG_ERROR.code);
}

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (label, detail) => {
        calls.push(detail && typeof detail === 'object' ? detail : {});
    };
    return { calls, restore: () => { console.error = original; } };
}

// ── processPayment ──────────────────────────────────────────────────────────

test('processPayment -- falla el insert en payments', async () => {
    mockAxiosGet({ status: 'approved', metadata: { tenant_id: 't1', user_id: 'u1', type: 'subscription' }, transaction_amount: 20 });
    const mock = buildSupabaseAdminMock('payments', 'insert', PG_ERROR);
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processPayment('pay_1'), cap.calls);
    } finally { cap.restore(); }
});

test('processPayment (campaign_credits) -- falla el update de campaign_credits_balance', async () => {
    mockAxiosGet({ status: 'approved', metadata: { tenant_id: 't1', user_id: 'u1', type: 'campaign_credits', credits: '10' }, transaction_amount: 5 });
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processPayment('pay_2'), cap.calls);
    } finally { cap.restore(); }
});

test('processPayment (closer_campaign_pass) -- falla el upsert de business_settings', async () => {
    mockAxiosGet({ status: 'approved', metadata: { tenant_id: 't1', user_id: 'u1', type: 'closer_campaign_pass' }, transaction_amount: 19 });
    const mock = buildSupabaseAdminMock('business_settings', 'upsert', PG_ERROR);
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processPayment('pay_3'), cap.calls);
    } finally { cap.restore(); }
});

test('processPayment (subscription) -- falla el update de tenants.plan', async () => {
    mockAxiosGet({ status: 'approved', metadata: { tenant_id: 't1', user_id: 'u1', type: 'subscription', plan: 'pro' }, transaction_amount: 39 });
    const mock = buildSupabaseAdminMock('tenants', 'update', PG_ERROR);
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processPayment('pay_4'), cap.calls);
    } finally { cap.restore(); }
});

test('processPayment (subscription) -- falla el update de users (monthly_message_limit/plan)', async () => {
    mockAxiosGet({ status: 'approved', metadata: { tenant_id: 't1', user_id: 'u1', type: 'subscription', plan: 'pro' }, transaction_amount: 39 });
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processPayment('pay_5'), cap.calls);
    } finally { cap.restore(); }
});

test('processPayment (addon_webchat) -- falla el update de webchat_enabled', async () => {
    mockAxiosGet({ status: 'approved', metadata: { tenant_id: 't1', user_id: 'u1', type: 'addon_webchat' }, transaction_amount: 9 });
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processPayment('pay_6'), cap.calls);
    } finally { cap.restore(); }
});

// ── processSubscription ─────────────────────────────────────────────────────

test('processSubscription -- falla el update de subscriptions (status/periodo)', async () => {
    mockAxiosGet({ status: 'authorized', external_reference: 't1', auto_recurring: { start_date: '2026-01-01', end_date: '2026-02-01' } });
    const mock = buildSupabaseAdminMock('subscriptions', 'update', PG_ERROR, {
        subscriptionsFixture: { user_id: 'u1', addon_webchat: false }
    });
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processSubscription('preapproval_1'), cap.calls);
    } finally { cap.restore(); }
});

test('processSubscription (cancelled, addon_webchat) -- falla el update de webchat_enabled=false', async () => {
    mockAxiosGet({ status: 'cancelled', external_reference: 't1', auto_recurring: {} });
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR, {
        subscriptionsFixture: { user_id: 'u1', addon_webchat: true }
    });
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processSubscription('preapproval_2'), cap.calls);
    } finally { cap.restore(); }
});

test('processSubscription (cancelled, plan normal) -- falla el update de tenants.plan=starter', async () => {
    mockAxiosGet({ status: 'cancelled', external_reference: 't1', auto_recurring: {} });
    const mock = buildSupabaseAdminMock('tenants', 'update', PG_ERROR, {
        subscriptionsFixture: { user_id: 'u1', addon_webchat: false }
    });
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processSubscription('preapproval_3'), cap.calls);
    } finally { cap.restore(); }
});

test('processSubscription (cancelled, plan normal) -- falla el update de users (limit/plan=starter)', async () => {
    mockAxiosGet({ status: 'cancelled', external_reference: 't1', auto_recurring: {} });
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR, {
        subscriptionsFixture: { user_id: 'u1', addon_webchat: false }
    });
    const router = loadWebhook(mock);
    const cap = captureConsoleError();
    try {
        await assertLoggedNotThrown(() => router.__testables.processSubscription('preapproval_4'), cap.calls);
    } finally { cap.restore(); }
});

/**
 * tests/stripeWebhookErrorHandling.test.js — A18, tanda 1 (18 nov 2026).
 *
 * Ninguna de las ~16 escrituras de processStripeEvent() (routes/stripeWebhook.js)
 * chequeaba `error` -- el cliente de Supabase no tira excepción ante un
 * error de Postgrest (RLS, columna, constraint), devuelve {data, error}
 * normalmente. Un cliente paga, Stripe manda el webhook, la escritura de
 * plan/crédito/estado falla del lado de la base, y el código nunca se
 * entera: responde 200 a Stripe (ya se mandó antes de procesar) y el log
 * no dice nada.
 *
 * Cada test de este archivo fuerza el error de UNA escritura puntual (vía
 * el mock de supabaseAdmin) e invoca processStripeEvent() directo
 * (expuesto como __testables, sin fraguar una firma real de Stripe).
 * Antes del fix, ninguno de estos tests fallaba (el error se perdía en
 * silencio); ahora todos deben rechazar la promesa con el error real.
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

const FIXTURES = {
    users: { campaign_credits_balance: 5, whatsapp_overage_balance_usd: 2 },
    business_settings: { closer_paid_campaign_credits: 0 },
    subscriptions: { plan: 'pro', user_id: 'user-1', tenant_id: 'tenant-1', addon_webchat: false }
};

/**
 * @param {string} failTable
 * @param {string} failOp - 'insert' | 'update' | 'upsert'
 * @param {object} failError - el error de Postgrest a devolver en ese sitio puntual
 * @param {number} [failOccurrence] - si la misma tabla+op se escribe más de
 *   una vez en el mismo evento (ej. 'users' en distintas ramas), cuál
 *   ocurrencia debe fallar (1-indexed). Default: la primera.
 */
function buildSupabaseAdminMock(failTable, failOp, failError, failOccurrence = 1) {
    const calls = [];
    const occurrenceCount = {};

    function shouldFailHere(table, op) {
        if (table !== failTable || op !== failOp) return false;
        const key = `${table}:${op}`;
        occurrenceCount[key] = (occurrenceCount[key] || 0) + 1;
        return occurrenceCount[key] === failOccurrence;
    }

    const supabaseAdmin = {
        from(table) {
            return {
                insert: async (row) => {
                    calls.push({ table, op: 'insert', row });
                    return { data: null, error: shouldFailHere(table, 'insert') ? failError : null };
                },
                update: (row) => ({
                    eq: async (col, val) => {
                        calls.push({ table, op: 'update', row, col, val });
                        return { data: null, error: shouldFailHere(table, 'update') ? failError : null };
                    }
                }),
                upsert: async (row, opts) => {
                    calls.push({ table, op: 'upsert', row, opts });
                    return { data: null, error: shouldFailHere(table, 'upsert') ? failError : null };
                },
                select: () => ({
                    eq: () => ({
                        single: async () => ({ data: FIXTURES[table] || {}, error: null }),
                        maybeSingle: async () => ({ data: FIXTURES[table] || {}, error: null })
                    })
                })
            };
        }
    };
    return { supabaseAdmin, calls };
}

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

function buildStripeEvent(type, object) {
    return { type, data: { object } };
}

async function expectThrows(promise) {
    let threw = false;
    try {
        await promise;
    } catch (e) {
        threw = true;
        assert.equal(e.code, PG_ERROR.code);
    }
    assert.ok(threw, 'processStripeEvent debía rechazar la promesa con el error real, no tragarlo');
}

function loadProcessStripeEvent(mock) {
    mockModule('services/supabaseClient.js', { supabaseAdmin: mock.supabaseAdmin });
    const router = freshRequire('routes/stripeWebhook.js');
    return router.__testables.processStripeEvent;
}

// ── checkout.session.completed: subscription ──────────────────────────────

test('checkout.session.completed (subscription) -- falla el insert en payments', async () => {
    const mock = buildSupabaseAdminMock('payments', 'insert', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'subscription', plan: 'pro' },
        subscription: 'sub_1', payment_intent: null, amount_total: 2000
    });
    await expectThrows(processStripeEvent(event));
});

test('checkout.session.completed (subscription) -- falla el update de tenants.plan', async () => {
    const mock = buildSupabaseAdminMock('tenants', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'subscription', plan: 'pro' },
        subscription: 'sub_1', payment_intent: null, amount_total: 2000
    });
    await expectThrows(processStripeEvent(event));
});

test('checkout.session.completed (subscription) -- falla el update de users (monthly_message_limit/plan)', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'subscription', plan: 'pro' },
        subscription: 'sub_1', payment_intent: null, amount_total: 2000
    });
    await expectThrows(processStripeEvent(event));
});

test('checkout.session.completed (subscription) -- falla el upsert de subscriptions', async () => {
    const mock = buildSupabaseAdminMock('subscriptions', 'upsert', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'subscription', plan: 'pro' },
        subscription: 'sub_1', payment_intent: null, amount_total: 2000
    });
    await expectThrows(processStripeEvent(event));
});

// ── checkout.session.completed: campaign_credits ──────────────────────────

test('checkout.session.completed (campaign_credits) -- falla el update de campaign_credits_balance', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'campaign_credits', credits: '10' },
        subscription: null, payment_intent: 'pi_1', amount_total: 500
    });
    await expectThrows(processStripeEvent(event));
});

// ── checkout.session.completed: closer_campaign_pass ──────────────────────

test('checkout.session.completed (closer_campaign_pass) -- falla el upsert de business_settings', async () => {
    const mock = buildSupabaseAdminMock('business_settings', 'upsert', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'closer_campaign_pass' },
        subscription: null, payment_intent: 'pi_2', amount_total: 1900
    });
    await expectThrows(processStripeEvent(event));
});

// ── checkout.session.completed: whatsapp_overage_topup ────────────────────

test('checkout.session.completed (whatsapp_overage_topup) -- falla el update de whatsapp_overage_balance_usd', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'whatsapp_overage_topup' },
        subscription: null, payment_intent: 'pi_3', amount_total: 1000
    });
    await expectThrows(processStripeEvent(event));
});

// ── checkout.session.completed: addon_webchat ──────────────────────────────

test('checkout.session.completed (addon_webchat) -- falla el update de webchat_enabled', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'addon_webchat' },
        subscription: 'sub_2', payment_intent: null, amount_total: 900
    });
    await expectThrows(processStripeEvent(event));
});

test('checkout.session.completed (addon_webchat) -- falla el upsert de subscriptions', async () => {
    const mock = buildSupabaseAdminMock('subscriptions', 'upsert', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('checkout.session.completed', {
        metadata: { tenant_id: 'tenant-1', user_id: 'user-1', type: 'addon_webchat' },
        subscription: 'sub_2', payment_intent: null, amount_total: 900
    });
    await expectThrows(processStripeEvent(event));
});

// ── invoice.payment_succeeded ──────────────────────────────────────────────

test('invoice.payment_succeeded -- falla el update de subscriptions (periodo)', async () => {
    const mock = buildSupabaseAdminMock('subscriptions', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('invoice.payment_succeeded', {
        subscription: 'sub_1', lines: { data: [{ period: { start: 1700000000, end: 1702592000 } }] }
    });
    await expectThrows(processStripeEvent(event));
});

test('invoice.payment_succeeded -- falla el reset de monthly_message_limit', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('invoice.payment_succeeded', {
        subscription: 'sub_1', lines: { data: [{ period: { start: 1700000000, end: 1702592000 } }] }
    });
    await expectThrows(processStripeEvent(event));
});

// ── invoice.payment_failed ──────────────────────────────────────────────────

test('invoice.payment_failed -- falla el update de subscriptions.status=past_due', async () => {
    const mock = buildSupabaseAdminMock('subscriptions', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('invoice.payment_failed', { subscription: 'sub_1' });
    await expectThrows(processStripeEvent(event));
});

// ── customer.subscription.deleted ───────────────────────────────────────────

test('customer.subscription.deleted -- falla el update de subscriptions.status=cancelled', async () => {
    const mock = buildSupabaseAdminMock('subscriptions', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('customer.subscription.deleted', { id: 'sub_1' });
    await expectThrows(processStripeEvent(event));
});

test('customer.subscription.deleted (addon_webchat) -- falla el update de webchat_enabled=false', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    mockModule('services/supabaseClient.js', { supabaseAdmin: mock.supabaseAdmin });
    const router = freshRequire('routes/stripeWebhook.js');
    // Este caso necesita que el fixture de subscriptions diga addon_webchat:true
    mock.supabaseAdmin.from = (table) => ({
        update: (row) => ({
            eq: async (col, val) => ({ data: null, error: (table === 'users') ? PG_ERROR : null })
        }),
        select: () => ({ eq: () => ({ single: async () => ({ data: { ...FIXTURES.subscriptions, addon_webchat: true }, error: null }) }) })
    });
    const event = buildStripeEvent('customer.subscription.deleted', { id: 'sub_1' });
    await expectThrows(router.__testables.processStripeEvent(event));
});

test('customer.subscription.deleted (plan normal) -- falla el update de tenants.plan=starter', async () => {
    const mock = buildSupabaseAdminMock('tenants', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('customer.subscription.deleted', { id: 'sub_1' });
    await expectThrows(processStripeEvent(event));
});

test('customer.subscription.deleted (plan normal) -- falla el update de users (limit/plan=starter)', async () => {
    const mock = buildSupabaseAdminMock('users', 'update', PG_ERROR);
    const processStripeEvent = loadProcessStripeEvent(mock);
    const event = buildStripeEvent('customer.subscription.deleted', { id: 'sub_1' });
    await expectThrows(processStripeEvent(event));
});

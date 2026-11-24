/**
 * tests/webhooksBillingErrorHandling.test.js — A18, tanda 1 (18 nov 2026).
 *
 * creditOneOffPurchase() (routes/webhooks-billing.js) tenía 4 escrituras
 * sin chequear `error` -- la más crítica es el insert final en `payments`,
 * del que depende la PROPIA idempotencia de la función (lee de esa misma
 * tabla al principio). Si ese insert fallaba en silencio, un webhook de
 * PayPal reintentado nunca encontraba el registro previo y volvía a
 * acreditar el crédito de nuevo.
 *
 * Este archivo construye su propio cliente de Supabase fake vía
 * createClient() de '@supabase/supabase-js' (no via services/supabaseClient.js
 * -- webhooks-billing.js arma su propio cliente directo), mismo patrón que
 * tests/billing-signature-security.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

/**
 * @param {string} failTable
 * @param {string} failOp - 'insert' | 'update' | 'upsert'
 */
function buildMockClient(failTable, failOp) {
    function shouldFail(table, op) { return table === failTable && op === failOp; }
    const client = {
        from(table) {
            return {
                select: () => ({
                    eq: () => ({
                        maybeSingle: async () => ({ data: null, error: null }) // sin pago previo -- pasa la idempotencia
                    })
                }),
                update: (row) => ({
                    eq: async () => ({ data: null, error: shouldFail(table, 'update') ? PG_ERROR : null })
                }),
                upsert: async (row, opts) => ({ data: null, error: shouldFail(table, 'upsert') ? PG_ERROR : null }),
                insert: async (row) => ({ data: null, error: shouldFail(table, 'insert') ? PG_ERROR : null })
            };
        },
        rpc: async () => ({ data: null, error: null })
    };
    return client;
}

function loadWebhooksBilling(client) {
    mockPackage('@supabase/supabase-js', { createClient: () => client });
    mockModule('services/commissionEngine.js', {
        markReferralConverted: async () => {},
        generateCommission: async () => {},
        handleChurn: async () => {}
    });
    mockModule('middleware/messageLimit.js', { evictCache: () => {} });
    return freshRequire('routes/webhooks-billing.js');
}

async function expectThrows(promise, expectedCode = PG_ERROR.code) {
    let threw = false;
    try {
        await promise;
    } catch (e) {
        threw = true;
        assert.equal(e.code, expectedCode);
    }
    assert.ok(threw, 'creditOneOffPurchase debía rechazar con el error real, no tragarlo');
}

test('creditOneOffPurchase (campaign_credits) -- falla el update de campaign_credits_balance', async () => {
    const client = buildMockClient('users', 'update');
    const router = loadWebhooksBilling(client);
    await expectThrows(router.__testables.creditOneOffPurchase('t1', 'campaign_credits', 'pay_1', 5));
});

test('creditOneOffPurchase (closer_campaign_pass) -- falla el upsert de business_settings', async () => {
    const client = buildMockClient('business_settings', 'upsert');
    const router = loadWebhooksBilling(client);
    await expectThrows(router.__testables.creditOneOffPurchase('t1', 'closer_campaign_pass', 'pay_2', 19));
});

test('creditOneOffPurchase (whatsapp_overage_topup) -- falla el update de whatsapp_overage_balance_usd', async () => {
    const client = buildMockClient('users', 'update');
    const router = loadWebhooksBilling(client);
    await expectThrows(router.__testables.creditOneOffPurchase('t1', 'whatsapp_overage_topup', 'pay_3', 10));
});

test('creditOneOffPurchase -- falla el insert final en payments (del que depende su PROPIA idempotencia)', async () => {
    const client = buildMockClient('payments', 'insert');
    const router = loadWebhooksBilling(client);
    await expectThrows(router.__testables.creditOneOffPurchase('t1', 'campaign_credits', 'pay_4', 5));
});

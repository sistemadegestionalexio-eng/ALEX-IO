/**
 * tests/ycloudWalletSuperadminRoutes.test.js — decisión 2 del dueño sobre
 * YCloud BYO (docs/PENDIENTES-ALEXIO.md punto 0, 12 dic 2026): endpoints de
 * SUPERADMIN para habilitar la wallet y cargar saldo a mano.
 *
 * Confirma sobre todo el guardrail de /enable: no se puede habilitar la
 * wallet para un tenant que no está en modo `plataforma` de YCloud (en
 * modo `propia` el comercio ya paga directo a SU cuenta -- no tiene
 * sentido, y sería una forma de cobrarle dos veces).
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

function buildDbMock({ sessionYcloudMode = null, rpcResult = null, rpcError = null } = {}) {
    const updates = [];
    const rpcCalls = [];
    const db = {
        from(table) {
            return {
                select() { return this; },
                eq() { return this; },
                order() { return this; },
                limit() { return this; },
                async maybeSingle() {
                    if (table === 'whatsapp_sessions') return { data: sessionYcloudMode !== null ? { ycloud_mode: sessionYcloudMode } : null };
                    if (table === 'users') return { data: { ycloud_wallet_enabled: true, ycloud_wallet_balance_cents: 1234 } };
                    return { data: null };
                },
                update(row) {
                    return {
                        eq: async () => { updates.push({ table, row }); return { error: null }; },
                    };
                },
                insert: async () => ({ error: null }),
            };
        },
        async rpc(name, args) {
            rpcCalls.push({ name, args });
            if (rpcError) return { error: rpcError };
            return { data: rpcResult };
        },
    };
    return { db, updates, rpcCalls };
}

function buildApp(mock) {
    mockModule('services/supabaseClient.js', { supabaseAdmin: mock.db, supabase: mock.db });
    delete require.cache[require.resolve(path.join(__dirname, '..', 'routes/superadmin/_shared.js'))];
    delete require.cache[require.resolve(path.join(__dirname, '..', 'utils/platformAlerts.js'))];
    const router = freshRequire('routes/superadmin/billingRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { email: 'admin@test.com' }; next(); });
    app.use('/', router);
    return app;
}

async function req(app, method, urlPath, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, json };
    } finally {
        server.close();
    }
}

test('POST /ycloud-wallet/:id/enable -- rechaza si el tenant no está en modo plataforma', async () => {
    const mock = buildDbMock({ sessionYcloudMode: 'propia' });
    const app = buildApp(mock);

    const { status, json } = await req(app, 'POST', '/ycloud-wallet/tenant1/enable', {});

    assert.equal(status, 400);
    assert.equal(json.code, 'YCLOUD_WALLET_WRONG_MODE');
    assert.equal(mock.updates.length, 0);
});

test('POST /ycloud-wallet/:id/enable -- permite para modo plataforma', async () => {
    const mock = buildDbMock({ sessionYcloudMode: 'plataforma' });
    const app = buildApp(mock);

    const { status, json } = await req(app, 'POST', '/ycloud-wallet/tenant1/enable', {});

    assert.equal(status, 200);
    assert.equal(json.enabled, true);
    assert.equal(mock.updates.length, 1);
    assert.equal(mock.updates[0].row.ycloud_wallet_enabled, true);
});

test('POST /ycloud-wallet/:id/deposit -- valida amountCents > 0', async () => {
    const mock = buildDbMock({});
    const app = buildApp(mock);

    const { status, json } = await req(app, 'POST', '/ycloud-wallet/tenant1/deposit', { amountCents: 0 });

    assert.equal(status, 400);
    assert.equal(mock.rpcCalls.length, 0);
});

test('POST /ycloud-wallet/:id/deposit -- llama a la RPC atómica y devuelve el nuevo saldo', async () => {
    const mock = buildDbMock({ rpcResult: [{ balance_cents: 51234 }] });
    const app = buildApp(mock);

    const { status, json } = await req(app, 'POST', '/ycloud-wallet/tenant1/deposit', { amountCents: 50000, note: 'carga inicial' });

    assert.equal(status, 200);
    assert.equal(json.balanceCents, 51234);
    assert.equal(mock.rpcCalls.length, 1);
    assert.equal(mock.rpcCalls[0].name, 'ycloud_wallet_deposit');
    assert.equal(mock.rpcCalls[0].args.p_amount_cents, 50000);
    assert.equal(mock.rpcCalls[0].args.p_created_by, 'admin@test.com');
});

test('GET /ycloud-wallet/:id -- devuelve enabled + balance', async () => {
    const mock = buildDbMock({});
    const app = buildApp(mock);

    const { status, json } = await req(app, 'GET', '/ycloud-wallet/tenant1');

    assert.equal(status, 200);
    assert.equal(json.enabled, true);
    assert.equal(json.balanceCents, 1234);
});

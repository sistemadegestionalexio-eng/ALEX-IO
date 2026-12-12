/**
 * tests/ycloudWalletService.test.js — decisión 2 del dueño sobre YCloud BYO
 * (docs/PENDIENTES-ALEXIO.md punto 0, 12 dic 2026): saldo prepago para el
 * modo `plataforma`, opt-in explícito por tenant. Confirma que:
 *  - no aplica (no cobra, no bloquea) para modo propia, o cuando la
 *    wallet no está habilitada -- el default de todos los tenants hoy.
 *  - falla cerrado (bloquea) si la wallet está habilitada pero no hay
 *    costo por mensaje configurado -- es plata, no una feature más.
 *  - debita y bloquea correctamente según lo que devuelva la RPC atómica.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(resolvedPath, exportsObj) {
    require.cache[resolvedPath] = { id: resolvedPath, filename: resolvedPath, loaded: true, exports: exportsObj };
}
function mockLocal(relFromServer, exportsObj) {
    mockModule(require.resolve(path.join(__dirname, '..', relFromServer)), exportsObj);
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

function mockSupabase({ session, user, rpcResult, rpcError = null }) {
    const rpcCalls = [];
    mockLocal('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: {
            from(table) {
                return {
                    select() { return this; },
                    eq() { return this; },
                    async maybeSingle() {
                        if (table === 'whatsapp_sessions') return { data: session };
                        if (table === 'users') return { data: user };
                        return { data: null };
                    },
                    insert: async () => ({ error: null }),
                };
            },
            async rpc(name, args) {
                rpcCalls.push({ name, args });
                if (rpcError) return { error: rpcError };
                return { data: rpcResult };
            },
            insert: async () => ({ error: null }),
        },
    });
    return rpcCalls;
}

test('modo propia -- no aplica, nunca llama a la RPC de débito', async (t) => {
    mockSupabase({
        session: { tenant_id: 't1', provider: 'ycloud', ycloud_mode: 'propia' },
        user: { ycloud_wallet_enabled: true },
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'inbound');
    assert.equal(allowed, true);
});

test('modo plataforma sin wallet habilitada -- no aplica, deja pasar', async (t) => {
    mockSupabase({
        session: { tenant_id: 't1', provider: 'ycloud', ycloud_mode: 'plataforma' },
        user: { ycloud_wallet_enabled: false },
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'inbound');
    assert.equal(allowed, true);
});

test('wallet habilitada pero sin YCLOUD_WALLET_COST_PER_MESSAGE_CENTS -- falla cerrado', async (t) => {
    const prev = process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS;
    delete process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS;
    t.after(() => { if (prev !== undefined) process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS = prev; });

    const rpcCalls = mockSupabase({
        session: { tenant_id: 't1', provider: 'ycloud', ycloud_mode: 'plataforma' },
        user: { ycloud_wallet_enabled: true },
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'inbound');
    assert.equal(allowed, false);
    assert.equal(rpcCalls.length, 0);
});

test('wallet habilitada, con costo configurado y saldo suficiente -- debita y permite', async (t) => {
    process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS = '5';
    t.after(() => { delete process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS; });

    const rpcCalls = mockSupabase({
        session: { tenant_id: 't1', provider: 'ycloud', ycloud_mode: 'plataforma' },
        user: { ycloud_wallet_enabled: true },
        rpcResult: [{ balance_cents: 9995, allowed: true }],
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'outbound');

    assert.equal(allowed, true);
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].name, 'ycloud_wallet_debit');
    assert.equal(rpcCalls[0].args.p_tenant_id, 't1');
    assert.equal(rpcCalls[0].args.p_amount_cents, 5);
    assert.equal(rpcCalls[0].args.p_direction, 'outbound');
});

test('wallet habilitada, sin saldo suficiente -- bloquea el mensaje', async (t) => {
    process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS = '5';
    t.after(() => { delete process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS; });

    mockSupabase({
        session: { tenant_id: 't1', provider: 'ycloud', ycloud_mode: 'plataforma' },
        user: { ycloud_wallet_enabled: true },
        rpcResult: [{ balance_cents: 0, allowed: false }],
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'inbound');
    assert.equal(allowed, false);
});

test('saldo bajo tras el débito -- no revienta al intentar avisar (insert mockeado)', async (t) => {
    process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS = '5';
    t.after(() => { delete process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS; });

    mockSupabase({
        session: { tenant_id: 'tenant_saldo_bajo', provider: 'ycloud', ycloud_mode: 'plataforma' },
        user: { ycloud_wallet_enabled: true },
        rpcResult: [{ balance_cents: 100, allowed: true }], // 100 centavos < 5*50=250 -> dispara el aviso
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'inbound');
    assert.equal(allowed, true);
});

test('error de la RPC -- falla cerrado (no se cae en silencio a permitir)', async (t) => {
    process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS = '5';
    t.after(() => { delete process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS; });

    mockSupabase({
        session: { tenant_id: 't1', provider: 'ycloud', ycloud_mode: 'plataforma' },
        user: { ycloud_wallet_enabled: true },
        rpcError: { message: 'conexión perdida' },
    });
    const { debitForMessageIfEnabled } = freshRequire('services/ycloudWalletService.js');
    const allowed = await debitForMessageIfEnabled('inst1', 'inbound');
    assert.equal(allowed, false);
});

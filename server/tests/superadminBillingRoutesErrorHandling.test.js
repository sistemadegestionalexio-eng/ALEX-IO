/**
 * tests/superadminBillingRoutesErrorHandling.test.js — A18, tanda 1
 * (18 nov 2026).
 *
 * routes/superadmin/billingRoutes.js tenía 6 escrituras sin chequear
 * `error` (líneas originales ~163, 342, 347+350, 356, 360, 380), dos de
 * ellas con un patrón de FALSA seguridad: un `.catch(() => {})` /
 * `.catch(async () => {fallback})` que nunca corre ante un error de
 * Postgrest (el cliente de Supabase resuelve {data, error}, no rechaza
 * la promesa) -- `increment_user_credits` (RPC) y el upsert de
 * `plan_configs`. Antes de este fix, el SuperAdmin veía `success:true`
 * sin importar si la escritura real funcionó.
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

/**
 * failSpecs: array de { table, op, error } -- la primera llamada que
 * matchee table+op devuelve ese error; el resto, éxito.
 */
function buildDbMock(failSpecs = [], fixtures = {}) {
    const calls = [];
    function errorFor(table, op) {
        const spec = failSpecs.find(s => s.table === table && s.op === op && !s._used);
        if (spec) { spec._used = true; return spec.error; }
        return null;
    }
    const db = {
        from(table) {
            return {
                insert: async (row) => {
                    calls.push({ table, op: 'insert', row });
                    return { data: null, error: errorFor(table, 'insert') };
                },
                update: (row) => ({
                    eq: async () => {
                        calls.push({ table, op: 'update', row });
                        return { data: null, error: errorFor(table, 'update') };
                    }
                }),
                upsert: async (row, opts) => {
                    calls.push({ table, op: 'upsert', row, opts });
                    return { data: null, error: errorFor(table, 'upsert') };
                },
                select: () => ({
                    eq: () => ({
                        single: async () => ({ data: fixtures[table] ?? null, error: null }),
                        maybeSingle: async () => ({ data: fixtures[table] ?? null, error: null })
                    })
                })
            };
        },
        rpc: async (name, args) => {
            calls.push({ table: '(rpc)', op: 'rpc', name, args });
            return { data: null, error: errorFor('(rpc)', name) };
        }
    };
    return { db, calls };
}

function buildApp(mock) {
    mockModule('services/supabaseClient.js', { supabaseAdmin: mock.db, supabase: mock.db });
    mockModule('services/commissionEngine.js', {
        markReferralConverted: async () => {},
        generateCommission: async () => ({ id: 'comm-1' })
    });
    // _shared.js calcula `const db = supabaseAdmin || supabase` UNA sola
    // vez al cargarse -- si queda cacheado de un test anterior, sigue
    // apuntando al mock viejo aunque se mockee supabaseClient.js de
    // nuevo. Hay que invalidarlo también en cada test.
    delete require.cache[require.resolve(path.join(__dirname, '..', 'routes/superadmin/_shared.js'))];
    // 18 nov 2026 (A18, raise_platform_alert): mismo problema -- utils/
    // platformAlerts.js destructura { supabase, supabaseAdmin } al
    // cargarse, así que también queda pegado al mock del primer test que
    // lo haya requerido si no se invalida acá.
    delete require.cache[require.resolve(path.join(__dirname, '..', 'utils/platformAlerts.js'))];
    const router = freshRequire('routes/superadmin/billingRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { email: 'admin@test.com' }; next(); });
    app.use('/', router);
    return app;
}

async function postJson(app, urlPath, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, json };
    } finally {
        server.close();
    }
}

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (label, detail) => calls.push({ label, detail });
    return { calls, restore: () => { console.error = original; } };
}

// ── set-plan: falla el insert en referrals (no bloquea la activación, pero se loguea) ──

test('POST /set-plan -- falla el insert de referrals: el plan se activa igual, pero el error se loguea (no desaparece)', async () => {
    const mock = buildDbMock(
        [{ table: 'referrals', op: 'insert', error: PG_ERROR }],
        { partners: { id: 'partner-1' } }
    );
    const app = buildApp(mock);
    const cap = captureConsoleError();
    let result;
    try {
        result = await postJson(app, '/set-plan', { tenantId: 'tenant-1', plan: 'PRO', referralPartnerId: 'partner-1' });
    } finally { cap.restore(); }

    assert.equal(result.status, 200);
    assert.equal(result.json.success, true);
    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del insert de referrals debía quedar logueado con detalle real');
});

// ── apply-promo: falla el update principal de users ──────────────────────

test('POST /apply-promo (webchat_free) -- falla el update de users -> 500, error real expuesto (no prod)', async () => {
    const mock = buildDbMock([{ table: 'users', op: 'update', error: PG_ERROR }]);
    const app = buildApp(mock);
    const result = await postJson(app, '/apply-promo', { tenantId: 'tenant-1', type: 'webchat_free' });
    assert.equal(result.status, 500);
    assert.match(result.json.error, /permission denied/i);
});

// ── apply-promo (extra_credits): falsa seguridad del RPC + fallback ───────

test('POST /apply-promo (extra_credits) -- falla la RPC increment_user_credits -> corre el fallback manual y success:true', async () => {
    const mock = buildDbMock(
        [{ table: '(rpc)', op: 'increment_user_credits', error: PG_ERROR }],
        { users: { campaign_credits_balance: 3 } }
    );
    const app = buildApp(mock);
    const cap = captureConsoleError();
    let result;
    try {
        result = await postJson(app, '/apply-promo', { tenantId: 'tenant-1', type: 'extra_credits' });
    } finally { cap.restore(); }

    assert.equal(result.status, 200);
    assert.equal(result.json.success, true);
    // Nota: hay un update previo de `users` no relacionado con A18 (línea
    // ~344, `updates.campaign_credits_balance = db.rpc ? 0 : undefined`
    // pone esa columna en 0 antes de llegar acá -- quirk preexistente,
    // fuera de alcance de este fix). El fallback manual es el que SUMA
    // 1000 sobre el fixture (3), así que se identifica por ese valor.
    const fallbackUpdate = mock.calls.find(c => c.table === 'users' && c.op === 'update' && c.row.campaign_credits_balance === 1003);
    assert.ok(fallbackUpdate, 'el fallback manual (users.update campaign_credits_balance) debía ejecutarse de verdad, sumando sobre el balance real');

    // 18 nov 2026 (verdict del dueño): aunque el fallback haya salido
    // bien, que la RPC haya fallado es en sí mismo algo que alguien tiene
    // que reconciliar -- no basta con parchear en silencio esta vez.
    const alertInsert = mock.calls.find(c => c.table === 'platform_alerts' && c.op === 'insert');
    assert.ok(alertInsert, 'debe quedar una fila en platform_alerts aunque el fallback haya cubierto el fallo de la RPC');
    assert.equal(alertInsert.row.kind, 'increment_user_credits_rpc_failed');
    assert.equal(alertInsert.row.tenant_id, 'tenant-1');
});

test('POST /apply-promo (extra_credits) -- falla la RPC Y el fallback manual -> 500 (ya no se traga el error), con alerta CRÍTICA aparte', async () => {
    const mock = buildDbMock(
        [
            { table: '(rpc)', op: 'increment_user_credits', error: PG_ERROR },
            // El primer users.update (línea ~349, setea updated_at +
            // campaign_credits_balance=0, no relacionado con A18) tiene
            // que salir bien -- placeholder de éxito explícito para que
            // consuma ESTE spec y no el real de abajo (errorFor() toma el
            // primer spec sin usar que matchee table+op, en orden).
            { table: 'users', op: 'update', error: null },
            // Este es el que SÍ debe fallar: el fallback manual real.
            { table: 'users', op: 'update', error: PG_ERROR }
        ],
        { users: { campaign_credits_balance: 3 } }
    );
    const app = buildApp(mock);
    const result = await postJson(app, '/apply-promo', { tenantId: 'tenant-1', type: 'extra_credits' });
    assert.equal(result.status, 500);

    // El peor caso real: el cliente no recibió nada. Tiene que quedar la
    // alerta "total_failure", más grave que la del solo-RPC de arriba.
    const criticalAlert = mock.calls.find(c => c.table === 'platform_alerts' && c.op === 'insert' && c.row.kind === 'increment_user_credits_total_failure');
    assert.ok(criticalAlert, 'debe quedar una alerta CRÍTICA cuando ni la RPC ni el fallback manual aplicaron los créditos');
    assert.equal(criticalAlert.row.tenant_id, 'tenant-1');
});

// ── apply-promo (extra_messages): falla el update de monthly_message_limit ─

test('POST /apply-promo (extra_messages) -- falla el update de monthly_message_limit -> 500', async () => {
    const mock = buildDbMock(
        [{ table: 'users', op: 'update', error: PG_ERROR }],
        { users: { monthly_message_limit: 1500 } }
    );
    const app = buildApp(mock);
    const result = await postJson(app, '/apply-promo', { tenantId: 'tenant-1', type: 'extra_messages' });
    assert.equal(result.status, 500);
});

// ── apply-promo: falla el insert de promotions (log, no fatal, pero visible) ─

test('POST /apply-promo -- falla el insert de promotions: la promo ya se aplicó, pero el error se loguea (antes desaparecía)', async () => {
    const mock = buildDbMock([{ table: 'promotions', op: 'insert', error: PG_ERROR }]);
    const app = buildApp(mock);
    const cap = captureConsoleError();
    let result;
    try {
        result = await postJson(app, '/apply-promo', { tenantId: 'tenant-1', type: 'webchat_free' });
    } finally { cap.restore(); }

    assert.equal(result.status, 200);
    assert.equal(result.json.success, true);
    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del insert de promotions debía quedar logueado con detalle real');
});

// ── update-plan-config: falsa seguridad del upsert de plan_configs ────────

test('POST /update-plan-config -- falla el upsert de plan_configs: no bloquea la respuesta, pero el error se loguea (antes desaparecía)', async () => {
    const mock = buildDbMock([{ table: 'plan_configs', op: 'upsert', error: PG_ERROR }]);
    const app = buildApp(mock);
    const cap = captureConsoleError();
    let result;
    try {
        result = await postJson(app, '/update-plan-config', { plan: 'pro', price: 147, discount: 0, limit: 15000 });
    } finally { cap.restore(); }

    assert.equal(result.status, 200);
    assert.equal(result.json.success, true);
    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del upsert de plan_configs debía quedar logueado con detalle real');

    // 18 nov 2026 (verdict del dueño): config global (no es de un tenant
    // puntual) -- tenant_id debe quedar null, no inventado.
    const alertInsert = mock.calls.find(c => c.table === 'platform_alerts' && c.op === 'insert');
    assert.ok(alertInsert, 'debe quedar una fila en platform_alerts cuando falla plan_configs');
    assert.equal(alertInsert.row.kind, 'plan_config_write_failed');
    assert.equal(alertInsert.row.tenant_id, null);
});

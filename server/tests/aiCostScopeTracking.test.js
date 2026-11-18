/**
 * tests/aiCostScopeTracking.test.js — A7 (18 nov 2026, segunda corrección
 * de verdict del dueño).
 *
 * Primera versión de A7 usaba una tabla separada (ai_platform_usage_logs).
 * El dueño la rechazó: "los costos quedarían en dos lugares y nadie suma".
 * El diseño correcto: una sola tabla (ai_usage_logs) con columna `scope`
 * ('tenant' | 'platform'), tenant_id ahora NULLABLE. trackAIUsage() acepta
 * tenantId:null + scope:'platform' -- nunca llama increment_ai_spend para
 * ese scope (no hay tenant al que facturarle), y nunca inventa un tenantId.
 *
 * También cubre que el comportamiento histórico (scope:'tenant', default,
 * usado por los ~14 callers existentes sin cambios) sigue intacto, y que
 * getAllTenantsCostSummary() filtra scope:'tenant' explícitamente para no
 * mezclar gasto de plataforma en el listado de clientes.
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

function flushSetImmediate() {
    return new Promise((resolve) => setImmediate(resolve));
}

function buildSupabaseMock({ insertError = null } = {}) {
    const inserts = [];
    const rpcCalls = [];
    const eqCalls = [];
    const supabase = {
        from(table) {
            return {
                insert: async (row) => {
                    inserts.push({ table, row });
                    return { data: null, error: insertError };
                },
                select: () => ({
                    eq: (col, val) => {
                        eqCalls.push({ table, col, val });
                        return {
                            gte: () => Promise.resolve({ data: [], error: null })
                        };
                    }
                })
            };
        },
        rpc: async (name, args) => {
            rpcCalls.push({ name, args });
            return { data: null, error: null };
        }
    };
    return { supabase, inserts, rpcCalls, eqCalls };
}

test('trackAIUsage con scope:"platform" -- tenant_id null, NUNCA llama increment_ai_spend', async () => {
    const { supabase, inserts, rpcCalls } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { trackAIUsage } = freshRequire('services/aiCostTracker.js');

    trackAIUsage({ scope: 'platform', provider: 'anthropic', model: 'claude-sonnet-5', tokensIn: 100, tokensOut: 50 });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].table, 'ai_usage_logs');
    assert.equal(inserts[0].row.scope, 'platform');
    assert.equal(inserts[0].row.tenant_id, null);
    assert.equal(rpcCalls.length, 0, 'scope:platform no debe facturarle a ningún tenant');
});

test('trackAIUsage con scope:"platform" IGNORA un tenantId recibido (nunca factura a un tenant real por error)', async () => {
    const { supabase, inserts, rpcCalls } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { trackAIUsage } = freshRequire('services/aiCostTracker.js');

    trackAIUsage({ scope: 'platform', tenantId: 'tenant-real-1', provider: 'gemini', model: 'gemini-flash', tokensIn: 10, tokensOut: 5 });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(inserts[0].row.tenant_id, null);
    assert.equal(rpcCalls.length, 0);
});

test('trackAIUsage sin scope (default "tenant") -- comportamiento histórico intacto: inserta y SÍ llama increment_ai_spend', async () => {
    const { supabase, inserts, rpcCalls } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    // scope:'tenant' llama require('./observability') de forma perezosa
    // (dentro del callback) -- se mockea para no cargar el módulo real,
    // que registra un cron.schedule() a nivel de módulo (mantiene el
    // proceso vivo indefinidamente, nada que ver con lo que este test
    // verifica).
    mockModule('services/observability.js', { recordAiUsage: () => {} });
    const { trackAIUsage } = freshRequire('services/aiCostTracker.js');

    trackAIUsage({ tenantId: 'tenant-real-1', provider: 'openai', model: 'gpt-4o-mini', tokensIn: 100, tokensOut: 50 });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].row.scope, 'tenant');
    assert.equal(inserts[0].row.tenant_id, 'tenant-real-1');
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].name, 'increment_ai_spend');
    assert.equal(rpcCalls[0].args.p_tenant_id, 'tenant-real-1');
});

test('trackAIUsage scope:"tenant" (default) sin tenantId sigue siendo no-op (como siempre)', async () => {
    const { supabase, inserts } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { trackAIUsage } = freshRequire('services/aiCostTracker.js');

    trackAIUsage({ provider: 'openai', model: 'gpt-4o-mini', tokensIn: 10, tokensOut: 5 });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(inserts.length, 0);
});

test('getAllTenantsCostSummary filtra explícitamente scope:"tenant" (no mezcla gasto de plataforma en el listado de clientes)', async () => {
    const { supabase, eqCalls } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { getAllTenantsCostSummary } = freshRequire('services/aiCostTracker.js');

    await getAllTenantsCostSummary(30);

    const scopeFilter = eqCalls.find(c => c.table === 'ai_usage_logs' && c.col === 'scope');
    assert.ok(scopeFilter, 'getAllTenantsCostSummary debe filtrar por scope');
    assert.equal(scopeFilter.val, 'tenant');
});

/**
 * 18 nov 2026: regresión del hallazgo real en producción (650 filas en
 * ai_usage_logs, corte seco el 14 nov). El insert/rpc nunca chequeaban
 * `error` -- el cliente de Supabase no tira excepción ante un error de
 * Postgrest (RLS, columna faltante, constraint), devuelve
 * {data:null, error:{...}} normalmente. Sin el `if (error) throw error`
 * que el resto del proyecto siempre usa, un error de ESTE tipo nunca
 * llegaba al catch -- "fallaba" en silencio total, sin loguear nada,
 * porque el código ni se enteraba. Este test simula exactamente ese
 * error (un insert que resuelve con `error`, no que rechaza la promesa)
 * y verifica que ahora SÍ se detecta y se loguea fuerte.
 */
test('un error de Postgrest en el insert (ej. RLS, columna faltante) se detecta y se loguea con console.error, no se traga en silencio', async () => {
    const postgrestError = { message: 'column "scope" does not exist', code: '42703', details: null, hint: null };
    const { supabase, rpcCalls } = buildSupabaseMock({ insertError: postgrestError });
    mockModule('services/supabaseClient.js', { supabase });
    const { trackAIUsage } = freshRequire('services/aiCostTracker.js');

    const originalConsoleError = console.error;
    const errorCalls = [];
    console.error = (...args) => errorCalls.push(args);
    try {
        trackAIUsage({ scope: 'platform', provider: 'anthropic', model: 'claude-sonnet-5', tokensIn: 10, tokensOut: 5 });
        await flushSetImmediate();
        await flushSetImmediate();
    } finally {
        console.error = originalConsoleError;
    }

    assert.equal(errorCalls.length, 1, 'el error del insert debe loguearse con console.error');
    const loggedDetail = errorCalls[0].find(a => a && typeof a === 'object' && 'message' in a);
    assert.ok(loggedDetail, 'el console.error debe incluir el detalle real del error (no solo un string genérico)');
    assert.equal(loggedDetail.message, postgrestError.message);
    assert.equal(loggedDetail.code, postgrestError.code);
    // Ni el insert fallido debe disparar increment_ai_spend (ya se corta antes, con throw).
    assert.equal(rpcCalls.length, 0);
});

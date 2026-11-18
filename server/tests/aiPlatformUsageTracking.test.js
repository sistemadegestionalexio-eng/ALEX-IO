/**
 * tests/aiPlatformUsageTracking.test.js — A7 (18 nov 2026, corrección de
 * verdict del dueño).
 *
 * El A7 original llamaba trackAIUsage({ tenantId: null, ... }) para el
 * costo de Jarvis -- un no-op documentado porque trackAIUsage() hace
 * `if (!tenantId) return`. El dueño bloqueó el merge: cuando se destrabe,
 * NO puede ser un tenantId inventado (contamina ai_usage_logs y, peor,
 * increment_ai_spend() le sumaría gasto real a una fila de `users` que no
 * corresponde). Este test cubre trackPlatformAIUsage(): inserta en la
 * tabla separada ai_platform_usage_logs y NUNCA llama increment_ai_spend
 * (ni ningún otro rpc) -- no hay tenant al que facturarle nada.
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

function buildSupabaseMock() {
    const inserts = [];
    const rpcCalls = [];
    const supabase = {
        from(table) {
            return {
                insert: async (row) => {
                    inserts.push({ table, row });
                    return { data: null, error: null };
                }
            };
        },
        rpc: async (name, args) => {
            rpcCalls.push({ name, args });
            return { data: null, error: null };
        }
    };
    return { supabase, inserts, rpcCalls };
}

test('trackPlatformAIUsage inserta en ai_platform_usage_logs, no en ai_usage_logs', async () => {
    const { supabase, inserts } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { trackPlatformAIUsage } = freshRequire('services/aiCostTracker.js');

    trackPlatformAIUsage({
        source: 'jarvis',
        provider: 'anthropic',
        model: 'claude-sonnet-5',
        tokensIn: 100,
        tokensOut: 50
    });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].table, 'ai_platform_usage_logs');
    assert.equal(inserts[0].row.source, 'jarvis');
    assert.equal(inserts[0].row.tenant_id, undefined, 'no debe existir una columna/valor de tenant_id, ni siquiera null');
    assert.equal(inserts[0].row.tokens_in, 100);
    assert.equal(inserts[0].row.tokens_out, 50);
});

test('trackPlatformAIUsage NUNCA llama increment_ai_spend ni ningún otro rpc (no hay tenant al que facturarle)', async () => {
    const { supabase, rpcCalls } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { trackPlatformAIUsage } = freshRequire('services/aiCostTracker.js');

    trackPlatformAIUsage({
        source: 'jarvis',
        provider: 'gemini',
        model: 'gemini-flash',
        tokensIn: 200,
        tokensOut: 80
    });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(rpcCalls.length, 0, 'trackPlatformAIUsage no debe llamar ningún rpc de billing');
});

test('trackPlatformAIUsage sin `source` es un no-op (no inserta nada)', async () => {
    const { supabase, inserts } = buildSupabaseMock();
    mockModule('services/supabaseClient.js', { supabase });
    const { trackPlatformAIUsage } = freshRequire('services/aiCostTracker.js');

    trackPlatformAIUsage({ provider: 'anthropic', model: 'claude-sonnet-5', tokensIn: 10, tokensOut: 5 });
    await flushSetImmediate();
    await flushSetImmediate();

    assert.equal(inserts.length, 0);
});

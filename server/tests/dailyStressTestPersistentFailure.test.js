/**
 * tests/dailyStressTestPersistentFailure.test.js — 20 octubre 2026
 *
 * Pedido explícito del dueño: que el sistema avise solo cuando un modelo
 * queda roto, sin que haga falta notarlo a mano (ya pasó 3 veces en este
 * proyecto). dailyStressTestService.js's getPersistentlyFailingProviders()
 * distingue un proveedor que falla hoy por un blip transitorio (rate
 * limit, timeout) de uno que viene fallando sostenido varios días
 * (probable ID de modelo roto/retirado) mirando el historial real
 * guardado en daily_stress_test_results.
 *
 * Mismo patrón que el resto de los tests del proyecto: mock vía
 * require.cache, sin pegarle a ninguna API real ni a Supabase real.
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

/** Arma un mock de supabaseClient cuya cadena .from().select().order().limit() resuelve a `rows`. */
function mockSupabaseWithHistory(rows) {
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: {
            from: () => ({
                select: () => ({
                    order: () => ({
                        limit: async () => ({ data: rows, error: null })
                    })
                })
            })
        }
    });
}

const DOWN = { configured: true, available: false };
const UP = { configured: true, available: true };

test('sin ninguna falla hoy, no consulta historial y devuelve vacío', async () => {
    mockSupabaseWithHistory([{ ai_providers: { openai: DOWN } }]);
    const { getPersistentlyFailingProviders } = freshRequire('services/dailyStressTestService.js');

    const result = await getPersistentlyFailingProviders({ openai: UP, gemini: UP });
    assert.deepEqual(result, []);
});

test('un proveedor caído hoy, pero sano en la corrida de ayer -> blip transitorio, no se marca persistente', async () => {
    mockSupabaseWithHistory([{ ai_providers: { openai: UP } }]);
    const { getPersistentlyFailingProviders, PERSISTENT_FAILURE_DAYS } = freshRequire('services/dailyStressTestService.js');
    assert.equal(PERSISTENT_FAILURE_DAYS, 2, 'este test asume el umbral default de 2 días');

    const result = await getPersistentlyFailingProviders({ openai: DOWN });
    assert.deepEqual(result, []);
});

test('un proveedor caído hoy Y en la corrida de ayer -> se marca como fallando de forma persistente', async () => {
    mockSupabaseWithHistory([{ ai_providers: { openai: DOWN, gemini: UP } }]);
    const { getPersistentlyFailingProviders } = freshRequire('services/dailyStressTestService.js');

    const result = await getPersistentlyFailingProviders({ openai: DOWN, gemini: UP });
    assert.deepEqual(result, ['openai']);
});

test('sin suficiente historial todavía (menos corridas que el umbral) -> no asume nada', async () => {
    mockSupabaseWithHistory([]); // la tabla recién se creó, sin filas previas
    const { getPersistentlyFailingProviders } = freshRequire('services/dailyStressTestService.js');

    const result = await getPersistentlyFailingProviders({ openai: DOWN });
    assert.deepEqual(result, []);
});

test('un proveedor no configurado nunca se marca como persistente, aunque falte en el historial', async () => {
    mockSupabaseWithHistory([{ ai_providers: { openai: UP } }]);
    const { getPersistentlyFailingProviders } = freshRequire('services/dailyStressTestService.js');

    const result = await getPersistentlyFailingProviders({ openai: UP, minimax: { configured: false, available: false } });
    assert.deepEqual(result, []);
});

test('la query a Supabase falla -> degrada a vacío, nunca tira la corrida entera', async () => {
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: { from: () => { throw new Error('Supabase caído'); } }
    });
    const { getPersistentlyFailingProviders } = freshRequire('services/dailyStressTestService.js');

    const result = await getPersistentlyFailingProviders({ openai: DOWN });
    assert.deepEqual(result, []);
});

test('el email de alerta incluye el aviso real cuando hay un proveedor persistente, con el nombre del archivo a revisar', async () => {
    mockSupabaseWithHistory([{ ai_providers: { openai: DOWN } }]);
    const { buildAlertEmail, PERSISTENT_FAILURE_DAYS } = freshRequire('services/dailyStressTestService.js');

    const row = {
        overall_status: 'degraded',
        ai_providers: { openai: DOWN },
        raw_details: { persistently_failing_providers: ['openai'] }
    };
    const { text } = buildAlertEmail(row);
    assert.ok(text.includes('openai'), 'debe nombrar el proveedor roto');
    assert.ok(text.includes(String(PERSISTENT_FAILURE_DAYS)), 'debe mencionar el umbral de días');
    assert.ok(text.includes('config/aiModels.js'), 'debe apuntar a dónde arreglarlo');
});

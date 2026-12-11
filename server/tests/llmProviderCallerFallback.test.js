/**
 * tests/llmProviderCallerFallback.test.js — 10 dic 2026.
 *
 * Cubre dos cosas del incidente de hoy (CircuitBreaker CLAUDE OPEN por
 * saldo de Anthropic agotado):
 *  1) callSequentialFallback() realmente salta a OpenAI cuando Claude falla
 *     por saldo bajo, y registra el fallo en circuitBreaker (sin tocar la
 *     base -- es puro estado en memoria).
 *  2) callClaude() ahora acepta un `model` opcional (usado por el gate
 *     síncrono de alexBrain.js para seguir usando Haiku/CLAUDE_FAST en vez
 *     de subirse en silencio a Sonnet por pasar a usar este helper).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const CREDIT_ERROR = {
    isAxiosError: true,
    message: 'Request failed with status code 400',
    response: { data: { error: { message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } } },
};

test('callSequentialFallback -- Claude sin crédito salta a OpenAI, sin tocar ninguna base', async () => {
    let claudeCalled = false;
    let openAiBody = null;
    mockPackage('axios', {
        post: async (url, body) => {
            if (url.includes('anthropic.com')) {
                claudeCalled = true;
                const err = new Error(CREDIT_ERROR.message);
                err.response = CREDIT_ERROR.response;
                throw err;
            }
            if (url.includes('openai.com')) {
                openAiBody = body;
                return { data: { choices: [{ message: { content: 'respuesta de OpenAI' } }] } };
            }
            throw new Error(`URL inesperada en el test: ${url}`);
        },
    });
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    process.env.OPENAI_API_KEY = 'sk-openai-test';
    const { callSequentialFallback } = freshRequire('services/llmProviderCaller.js');
    const { MODELS, FALLBACK_CHAINS } = freshRequire('config/aiModels.js');

    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI,
        'system prompt',
        'user prompt',
        { maxTokens: 150 },
    );

    assert.ok(claudeCalled, 'debería haber intentado Claude primero');
    assert.equal(result.provider, MODELS.OPENAI_CHAT, 'debería haber caído a OpenAI tras el fallo de Claude');
    assert.equal(result.text, 'respuesta de OpenAI');
    assert.ok(openAiBody, 'debería haber llamado realmente a OpenAI con un body');
});

test('callClaude -- usa el modelo pasado en opts.model en vez del Sonnet por defecto', async () => {
    let sentModel = null;
    mockPackage('axios', {
        post: async (url, body) => {
            sentModel = body.model;
            return { data: { content: [{ text: 'ok' }] } };
        },
    });
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    const { callClaude } = freshRequire('services/llmProviderCaller.js');
    const { MODELS } = freshRequire('config/aiModels.js');

    await callClaude('system', 'user', { model: MODELS.CLAUDE_FAST });
    assert.equal(sentModel, MODELS.CLAUDE_FAST, 'debería respetar el override de modelo (Haiku), no forzar Sonnet');

    await callClaude('system', 'user', {});
    assert.equal(sentModel, MODELS.CLAUDE, 'sin override, debería seguir usando Sonnet (comportamiento previo intacto)');
});

test('callSequentialFallback -- si Claude Y OpenAI fallan, cae a OpenRouter (red de contención final)', async () => {
    let openRouterBody = null;
    let openRouterHeaders = null;
    mockPackage('axios', {
        post: async (url, body, config) => {
            if (url.includes('anthropic.com')) throw new Error('ANTHROPIC_DOWN');
            if (url.includes('api.openai.com')) throw new Error('OPENAI_DOWN');
            if (url.includes('openrouter.ai')) {
                openRouterBody = body;
                openRouterHeaders = config?.headers;
                return { data: { choices: [{ message: { content: 'respuesta de OpenRouter' } }] } };
            }
            throw new Error(`URL inesperada en el test: ${url}`);
        },
    });
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    process.env.OPENAI_API_KEY = 'sk-openai-test';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    const { callSequentialFallback } = freshRequire('services/llmProviderCaller.js');
    const { MODELS, FALLBACK_CHAINS } = freshRequire('config/aiModels.js');

    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI,
        'system prompt',
        'user prompt',
        { maxTokens: 150 },
    );

    assert.equal(result.provider, MODELS.OPENROUTER, 'debería haber caído a OpenRouter tras fallar Claude y OpenAI');
    assert.equal(result.text, 'respuesta de OpenRouter');
    assert.equal(openRouterBody.model, 'openrouter/auto', 'debería usar el router propio de OpenRouter, no un modelo hardcodeado');
    assert.equal(openRouterHeaders.Authorization, 'Bearer sk-or-test');
});

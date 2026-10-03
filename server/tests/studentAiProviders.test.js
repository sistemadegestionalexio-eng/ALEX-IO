const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// 3 oct 2026 (investigación de integración con Puentes Globales): DeepSeek
// corre en servidores en China -- los productos de alumnos (tutor/coach) no
// deben usarlo salvo que STUDENT_ENABLE_DEEPSEEK=true esté puesto a mano.
// Este test NO pega a ninguna API real -- mockea el SDK 'openai' (usado tal
// cual también para el cliente de DeepSeek, mismo paquete con baseURL
// distinta) para confirmar, con evidencia real de qué proveedor fue
// invocado, que DeepSeek nunca se llama con el interruptor apagado (el
// default), y sí se intenta cuando está prendido explícitamente.

function mockModule(resolvedPath, exportsValue) {
    require.cache[resolvedPath] = { id: resolvedPath, filename: resolvedPath, loaded: true, exports: exportsValue };
}

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const openaiPath = require.resolve('openai');

// circuitBreaker.js es un singleton en memoria (mismo módulo real, mismo
// Map compartido entre tutorAgentService.js e interviewCoachAgentService.js
// -- ambos lo requieren desde services/). Sin resetear entre tests, 3
// fallos de OPENAI acumulados entre pruebas distintas abrirían el breaker
// de verdad y el 4to intento ni siquiera llegaría a llamar al cliente --
// encontrado corriendo esta misma suite (el orden casual de 3 tests hacía
// que coincidiera, pero era frágil ante un test nuevo). Se resetea el
// estado real de 'OPENAI'/'DEEPSEEK' antes de cada test para que cada uno
// sea independiente de verdad.
function resetCircuitBreaker() {
    const circuitBreaker = require(path.join(__dirname, '..', 'services/circuitBreaker.js'));
    for (const provider of ['OPENAI', 'DEEPSEEK']) {
        const state = circuitBreaker.getProviderState(provider);
        state.status = 'CLOSED';
        state.failures = 0;
        state.lastFailure = null;
    }
}

function installFakeOpenAI(calledProviders) {
    class FakeOpenAI {
        constructor(opts = {}) {
            this.provider = opts.baseURL ? 'DEEPSEEK' : 'OPENAI';
        }
        get chat() {
            const provider = this.provider;
            return {
                completions: {
                    create: async () => {
                        calledProviders.push(provider);
                        throw new Error(`${provider}_SIMULATED_FAILURE`);
                    }
                }
            };
        }
    }
    mockModule(openaiPath, FakeOpenAI);
}

const BASE_PARAMS = {
    systemPrompt: 'Sos un test.',
    history: [],
    userMsg: 'hola',
    tenantId: 'tenant_test_ai_providers',
    studentId: 'student_test_ai_providers'
};

test('tutor: con STUDENT_ENABLE_DEEPSEEK apagado (default), nunca se intenta DeepSeek', async () => {
    resetCircuitBreaker();
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
    process.env.OPENAI_API_KEY = 'sk-fake-openai';
    process.env.DEEPSEEK_API_KEY = 'fake-deepseek-key';

    const calledProviders = [];
    installFakeOpenAI(calledProviders);

    const { runTutorAgentLoop } = freshRequire('services/tutorAgentService.js');

    await assert.rejects(() => runTutorAgentLoop(BASE_PARAMS), /OPENAI_SIMULATED_FAILURE/);
    assert.deepEqual(calledProviders, ['OPENAI'], 'DeepSeek no debe intentarse con el interruptor apagado');
});

test('tutor: con STUDENT_ENABLE_DEEPSEEK=true, DeepSeek sí se intenta tras fallar OpenAI', async () => {
    resetCircuitBreaker();
    process.env.STUDENT_ENABLE_DEEPSEEK = 'true';
    process.env.OPENAI_API_KEY = 'sk-fake-openai';
    process.env.DEEPSEEK_API_KEY = 'fake-deepseek-key';

    const calledProviders = [];
    installFakeOpenAI(calledProviders);

    const { runTutorAgentLoop } = freshRequire('services/tutorAgentService.js');

    await assert.rejects(() => runTutorAgentLoop(BASE_PARAMS), /DEEPSEEK_SIMULATED_FAILURE/);
    assert.deepEqual(calledProviders, ['OPENAI', 'DEEPSEEK'], 'con el interruptor prendido, DeepSeek debe intentarse como respaldo real');

    delete process.env.STUDENT_ENABLE_DEEPSEEK;
});

test('coach: con STUDENT_ENABLE_DEEPSEEK apagado (default), nunca se intenta DeepSeek', async () => {
    resetCircuitBreaker();
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
    process.env.OPENAI_API_KEY = 'sk-fake-openai';
    process.env.DEEPSEEK_API_KEY = 'fake-deepseek-key';

    const calledProviders = [];
    installFakeOpenAI(calledProviders);

    const { runInterviewAgentLoop } = freshRequire('services/interviewCoachAgentService.js');

    await assert.rejects(() => runInterviewAgentLoop(BASE_PARAMS), /OPENAI_SIMULATED_FAILURE/);
    assert.deepEqual(calledProviders, ['OPENAI'], 'DeepSeek no debe intentarse con el interruptor apagado');
});

test.after(() => {
    delete require.cache[openaiPath];
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
});

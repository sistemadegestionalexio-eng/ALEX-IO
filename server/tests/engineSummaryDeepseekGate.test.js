/**
 * tests/engineSummaryDeepseekGate.test.js — auditoría 43277ea, bug #4.
 *
 * engineSummaryService.js (rúbrica final de POST /sessions/:id/end de la
 * API motor) mandaba la transcripción completa del alumno a
 * callSequentialFallback(['claude-sonnet-5','gpt-4o-mini','deepseek-chat'])
 * sin mirar STUDENT_ENABLE_DEEPSEEK -- el mismo interruptor que ya protege
 * a tutorAgentService.js/interviewCoachAgentService.js/
 * engineCoachAgentService.js/engineTutorAgentService.js (DeepSeek corre en
 * servidores en China, riesgo real de RGPD para alumnos de la UE).
 *
 * Mismo patrón que tests/studentAiProviders.test.js: mockea
 * callSequentialFallback() vía require.cache para capturar, con evidencia
 * real, qué lista de candidatos se le pasó -- sin pegar a ninguna API.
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

const capturedCandidates = [];

mockModule('services/llmProviderCaller.js', {
    callSequentialFallback: async (candidates) => {
        capturedCandidates.push(candidates);
        return { provider: candidates[0], text: '{"contenido_relevancia":{"score":8,"comment":""},"estructura_star":{"score":8,"comment":""},"comunicacion_claridad":{"score":8,"comment":""},"manejo_objeciones":{"score":8,"comment":""},"overall_comment":""}' };
    },
    stripJsonFences: (text) => text
});
mockModule('services/aiCostTracker.js', { trackAIUsage: () => undefined });

const BASE_TURNS = [
    { role: 'assistant', content: '¿Contame sobre tu experiencia?' },
    { role: 'user', content: 'Trabajé 3 años en ventas.' }
];

test.beforeEach(() => { capturedCandidates.length = 0; });

test('con STUDENT_ENABLE_DEEPSEEK apagado (default), deepseek-chat NUNCA viaja en la lista de candidatos', async () => {
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
    const { generateCoachFinalEvaluation } = freshRequire('services/engineSummaryService.js');

    const evaluation = await generateCoachFinalEvaluation({
        tenantId: 'tenant_test', instanceId: 'instance_test', orgRef: 'org_test', turns: BASE_TURNS
    });

    assert.ok(evaluation, 'debe devolver la rúbrica');
    assert.equal(capturedCandidates.length, 1);
    assert.deepEqual(capturedCandidates[0], ['claude-sonnet-5', 'gpt-4o-mini']);
    assert.ok(!capturedCandidates[0].includes('deepseek-chat'), 'deepseek-chat no debe estar en la lista con el interruptor apagado');
});

test('con STUDENT_ENABLE_DEEPSEEK=true, deepseek-chat sí viaja como último candidato (coach)', async () => {
    process.env.STUDENT_ENABLE_DEEPSEEK = 'true';
    const { generateCoachFinalEvaluation } = freshRequire('services/engineSummaryService.js');

    await generateCoachFinalEvaluation({
        tenantId: 'tenant_test', instanceId: 'instance_test', orgRef: 'org_test', turns: BASE_TURNS
    });

    assert.deepEqual(capturedCandidates[0], ['claude-sonnet-5', 'gpt-4o-mini', 'deepseek-chat']);
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
});

test('con STUDENT_ENABLE_DEEPSEEK apagado, el producto tutor tampoco incluye deepseek-chat', async () => {
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
    const { generateTutorFinalEvaluation } = freshRequire('services/engineSummaryService.js');

    await generateTutorFinalEvaluation({
        tenantId: 'tenant_test', instanceId: 'instance_test', orgRef: 'org_test', turns: BASE_TURNS
    });

    assert.deepEqual(capturedCandidates[0], ['claude-sonnet-5', 'gpt-4o-mini']);
});

test.after(() => {
    delete process.env.STUDENT_ENABLE_DEEPSEEK;
});

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { classifyAndGate, buildTurnAddendum, PRICE_CATALOG_ADDENDUM } = require('../services/intentGate');

// Cliente stub -- mismo patrón que intent-compiler/extractor.py: cualquier
// cosa con la misma forma (acá, .messages.create) sirve como extractor para
// los tests, sin llamar a la API real.
function stubClient(responder) {
    return {
        messages: {
            create: async (params) => responder(params),
        },
    };
}

function toolUseResponse(input) {
    return { content: [{ type: 'tool_use', name: 'clasificar_mensaje_entrante', input }] };
}

describe('services/intentGate', () => {
    test('clasifica ventas y marca pregunta_precio_o_catalogo cuando el modelo lo detecta', async () => {
        const client = stubClient(async () =>
            toolUseResponse({ intencion: 'ventas', pregunta_precio_o_catalogo: true, confianza: 'alta' })
        );
        const result = await classifyAndGate('¿Cuánto cuesta el servicio premium?', { client });

        assert.equal(result.intencion, 'ventas');
        assert.equal(result.pregunta_precio_o_catalogo, true);
        assert.equal(result.gateFailed, false);
    });

    test('buildTurnAddendum agrega la nota de no inventar precio solo si corresponde', async () => {
        const conInfo = { pregunta_precio_o_catalogo: true };
        const sinInfo = { pregunta_precio_o_catalogo: false };

        assert.equal(buildTurnAddendum(conInfo), PRICE_CATALOG_ADDENDUM);
        assert.equal(buildTurnAddendum(sinInfo), '');
        assert.equal(buildTurnAddendum(null), '');
    });

    test('falla abierto (no bloquea) si el modelo chico tarda más del timeout', async () => {
        // Timeout acortado solo para este test, para no esperar los 2500ms
        // reales -- se pide una instancia fresca del módulo porque el
        // timeout se lee de env una sola vez al cargarlo.
        const originalTimeout = process.env.INTENT_GATE_TIMEOUT_MS;
        process.env.INTENT_GATE_TIMEOUT_MS = '50';
        delete require.cache[require.resolve('../services/intentGate')];
        const freshIntentGate = require('../services/intentGate');

        const client = stubClient(() => new Promise((resolve) => setTimeout(resolve, 500).unref?.()));
        const result = await freshIntentGate.classifyAndGate('hola', { client });

        if (originalTimeout !== undefined) process.env.INTENT_GATE_TIMEOUT_MS = originalTimeout;
        else delete process.env.INTENT_GATE_TIMEOUT_MS;
        delete require.cache[require.resolve('../services/intentGate')];

        assert.equal(result.gateFailed, true);
        assert.equal(result.intencion, 'otros');
        assert.equal(result.pregunta_precio_o_catalogo, false);
    });

    test('falla abierto si el modelo chico tira una excepción', async () => {
        const client = stubClient(async () => {
            throw new Error('rate_limited');
        });
        const result = await classifyAndGate('hola', { client });

        assert.equal(result.gateFailed, true);
        assert.equal(result.confianza, 'baja');
    });

    test('falla abierto sin llamar al cliente si no hay API key configurada ni cliente inyectado', async () => {
        const originalKey = process.env.ANTHROPIC_API_KEY;
        delete process.env.ANTHROPIC_API_KEY;
        delete require.cache[require.resolve('../services/intentGate')];
        const freshIntentGate = require('../services/intentGate');

        const result = await freshIntentGate.classifyAndGate('hola');
        assert.equal(result.gateFailed, true);

        if (originalKey !== undefined) process.env.ANTHROPIC_API_KEY = originalKey;
        delete require.cache[require.resolve('../services/intentGate')];
    });

    test('mensaje vacío no llama al modelo y no queda marcado como fallo', async () => {
        let called = false;
        const client = stubClient(async () => {
            called = true;
            return toolUseResponse({ intencion: 'otros', pregunta_precio_o_catalogo: false, confianza: 'baja' });
        });

        const result = await classifyAndGate('   ', { client });
        assert.equal(called, false);
        assert.equal(result.gateFailed, false);
    });
});

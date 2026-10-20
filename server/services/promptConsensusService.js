/**
 * promptConsensusService.js
 *
 * 17 julio 2026 -- Fase A del rediseño del wizard de prompts (ver
 * CLAUDE.md, hallazgo de que el prompt de "DR MIGUEL ANGEL LOPEZ" salía
 * genérico). Antes, POST /api/saas/generate-prompt llamaba a UN solo
 * modelo (vía alexBrain.generateResponse(), que además hace su propia
 * selección de modelo -- llamarla dos veces muy probablemente pega al
 * MISMO proveedor las dos veces, y arrastra compliance gate/PII gate,
 * irrelevantes y riesgosos para esta llamada de utilidad de backend --
 * mismo tipo de falso positivo ya encontrado y arreglado en el Sync Risk
 * Gate esta sesión). Este servicio llama a 2 proveedores DISTINTOS en
 * paralelo con el mismo prompt, y combina el mejor bloque de cada uno
 * (scoring determinístico, no un modelo "juez" -- ver justificación en
 * el plan: más barato, sin latencia extra serial, sin punto de falla
 * nuevo).
 *
 * Escalera de degradación (nunca peor que antes):
 *   - >=2 proveedores devuelven JSON válido -> mergeBestBlocks (consenso)
 *   - exactamente 1 -> se usa ese candidato entero
 *   - 0 -> el caller cae al fallback de plantilla que ya existía
 */

const circuitBreaker = require('./circuitBreaker');
const { callClaude, callOpenAI, stripJsonFences } = require('./llmProviderCaller');
const { MODELS } = require('../config/aiModels');

const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();

// 17 julio 2026: 15s no alcanzaba para que Claude devuelva el JSON completo
// de 6 bloques + constitution (confirmado en vivo: "timeout of 15000ms
// exceeded" incluso con thinking desactivado) -- el cliente
// (PromptWizard.jsx) ya tolera hasta 30s, y los proveedores corren en
// paralelo (Promise.allSettled), así que subir el límite individual no
// suma tiempo total, solo le da margen real a la respuesta más lenta.
const TIMEOUT_MS = 25000;

// 17 julio 2026: a pedido explícito del dueño ("usa chat gpt y claude") --
// antes el 2do proveedor por defecto era DeepSeek/Gemini (fallaban en la
// prueba real: DeepSeek con 402 de saldo, Gemini con key inválida ya
// documentada). Se reemplaza por Claude, llamado directo (mismo patrón ya
// usado en alexBrain.js para el Sync Risk Gate/Shadow Audit -- axios
// directo a la API de Anthropic, no hay Cascade para Claude). Se usa
// claude-sonnet-5 (no Haiku) porque esto genera el prompt real que le
// habla al cliente final -- mismo criterio de "priorizar calidad" ya
// aplicado a followUpAgentService.js.
const SYSTEM_MSG = 'Eres un arquitecto de prompts para SaaS conversacional. Responde únicamente JSON válido.';

const PROVIDERS = {
    [MODELS.OPENAI_CHAT]: async (prompt) => {
        const text = await callOpenAI(SYSTEM_MSG, prompt, { timeout: TIMEOUT_MS });
        circuitBreaker.recordSuccess('OPENAI');
        return text;
    },
    [MODELS.CLAUDE]: async (prompt) => {
        const text = await callClaude(SYSTEM_MSG, prompt, { maxTokens: 2000, timeout: TIMEOUT_MS });
        circuitBreaker.recordSuccess('CLAUDE');
        return text;
    }
};

/** Hasta `max` proveedores sanos (key configurada + circuit breaker no lo tumbó), en orden de prioridad. */
function healthyProviders(max = 2) {
    const priority = [
        [MODELS.OPENAI_CHAT, OPENAI_KEY, 'OPENAI'],
        [MODELS.CLAUDE, ANTHROPIC_KEY, 'CLAUDE']
    ];
    return priority
        .filter(([, key, breakerName]) => key && circuitBreaker.isAvailable(breakerName))
        .slice(0, max)
        .map(([name]) => name);
}

/**
 * Llama a hasta 2 proveedores sanos en paralelo con el mismo prompt.
 * @returns {{parsed: Array<{provider:string,json:object}>, attempted: string[], errors: string[]}}
 */
async function generateConsensusPrompt(jsonMetaPrompt) {
    const candidates = healthyProviders(2);
    const results = await Promise.allSettled(
        candidates.map(name =>
            PROVIDERS[name](jsonMetaPrompt)
                .then(text => ({ provider: name, text }))
                .catch(err => {
                    const breakerName = name === MODELS.OPENAI_CHAT ? 'OPENAI' : 'CLAUDE';
                    circuitBreaker.recordFailure(breakerName, err.message);
                    throw err;
                })
        )
    );

    const parsed = results
        .filter(r => r.status === 'fulfilled')
        .map(r => {
            try {
                const json = JSON.parse(stripJsonFences(r.value.text));
                return json?.blocks ? { provider: r.value.provider, json } : null;
            } catch {
                return null;
            }
        })
        .filter(Boolean);

    return {
        parsed,
        attempted: candidates,
        errors: results.filter(r => r.status === 'rejected').map(r => r.reason?.message || 'unknown_error')
    };
}

/** Puntúa un bloque de texto: penaliza relleno "N/D"/"no definido", premia longitud real y coherencia con el input del wizard. */
function scoreBlock(text, blockKey, wizardInput) {
    if (!text || typeof text !== 'string') return -100;
    let score = 0;
    score -= (text.match(/N\/D|no definid[oa]/gi) || []).length * 20;
    score += Math.min(30, Math.max(0, text.split(/\s+/).length - 40));
    if (blockKey === 'restrictions' && Array.isArray(wizardInput?.limits) && wizardInput.limits.some(l => text.includes(l))) score += 10;
    if (blockKey === 'role_personality' && wizardInput?.nombre_bot && text.includes(wizardInput.nombre_bot)) score += 10;
    return score;
}

/**
 * Combina, bloque por bloque, el mejor candidato de entre 2+ respuestas parseadas.
 * Los 6 bloques se concatenan de forma independiente bajo headers separados
 * (whatsappSaas.js), así que no hay acoplamiento entre ellos -- mezclar es seguro.
 * @param {Array<{provider:string,json:object}>} parsed
 * @param {object} wizardInput
 */
function mergeBestBlocks(parsed, wizardInput) {
    const keys = ['role_personality', 'mission', 'conversation_flow', 'objection_handling', 'format_rules', 'restrictions'];
    const blocks = {};
    const totals = parsed.map(() => 0);

    keys.forEach(k => {
        let best = { score: -Infinity, idx: 0 };
        parsed.forEach((c, i) => {
            const s = scoreBlock(c.json.blocks?.[k], k, wizardInput);
            totals[i] += s;
            if (s > best.score) best = { score: s, idx: i };
        });
        blocks[k] = parsed[best.idx].json.blocks?.[k] || '';
    });

    const topIdx = totals.indexOf(Math.max(...totals));
    return {
        blocks,
        metaSource: parsed[topIdx],
        providersUsed: parsed.map(p => p.provider),
        winner: parsed[topIdx].provider
    };
}

module.exports = { generateConsensusPrompt, mergeBestBlocks };

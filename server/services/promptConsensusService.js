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

const axios = require('axios');
const circuitBreaker = require('./circuitBreaker');

const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const GEMINI_KEY = (process.env.GEMINI_API_KEY || process.env.GENAI_API_KEY || process.env.GOOGLE_API_KEY || '').replace(/['"]/g, '').trim();
const DEEPSEEK_KEY = (process.env.DEEPSEEK_API_KEY || '').trim();

const TIMEOUT_MS = 15000; // generación de JSON completo, más lenta que una respuesta de chat corta

// Mismos shapes de request que alexBrain.js (gpt-4o-mini / gemini-2.0-flash / deepseek-chat)
// -- no reusar generateResponse() directamente, ver nota arriba.
const PROVIDERS = {
    'gpt-4o-mini': async (prompt) => {
        const res = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o-mini',
            messages: [
                { role: 'system', content: 'Eres un arquitecto de prompts para SaaS conversacional. Responde únicamente JSON válido.' },
                { role: 'user', content: prompt }
            ]
        }, { headers: { Authorization: `Bearer ${OPENAI_KEY}` }, timeout: TIMEOUT_MS });
        const text = res.data.choices?.[0]?.message?.content;
        if (!text) throw new Error('OPENAI_EMPTY_RESPONSE');
        circuitBreaker.recordSuccess('OPENAI');
        return text;
    },
    'gemini-2.0-flash': async (prompt) => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${GEMINI_KEY}`;
        const res = await axios.post(url, {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 2000 },
            system_instruction: { parts: [{ text: 'Eres un arquitecto de prompts para SaaS conversacional. Responde únicamente JSON válido.' }] }
        }, { timeout: TIMEOUT_MS });
        const text = res.data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) throw new Error('GEMINI_EMPTY_RESPONSE');
        circuitBreaker.recordSuccess('GEMINI');
        return text;
    },
    'deepseek-chat': async (prompt) => {
        const res = await axios.post('https://api.deepseek.com/v1/chat/completions', {
            model: 'deepseek-chat',
            messages: [
                { role: 'system', content: 'Eres un arquitecto de prompts para SaaS conversacional. Responde únicamente JSON válido.' },
                { role: 'user', content: prompt }
            ]
        }, { headers: { Authorization: `Bearer ${DEEPSEEK_KEY}` }, timeout: TIMEOUT_MS });
        const text = res.data.choices?.[0]?.message?.content;
        if (!text) throw new Error('DEEPSEEK_EMPTY_RESPONSE');
        circuitBreaker.recordSuccess('DEEPSEEK');
        return text;
    }
};

/** Hasta `max` proveedores sanos (key configurada + circuit breaker no lo tumbó), en orden de prioridad. */
function healthyProviders(max = 2) {
    const priority = [
        ['gpt-4o-mini', OPENAI_KEY, 'OPENAI'],
        ['deepseek-chat', DEEPSEEK_KEY, 'DEEPSEEK'],
        ['gemini-2.0-flash', GEMINI_KEY, 'GEMINI']
    ];
    return priority
        .filter(([, key, breakerName]) => key && circuitBreaker.isAvailable(breakerName))
        .slice(0, max)
        .map(([name]) => name);
}

function stripJsonFences(text) {
    return (text || '').trim().replace(/^```(json)?\n?/i, '').replace(/\n?```$/i, '').trim();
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
                    const breakerName = name === 'gpt-4o-mini' ? 'OPENAI' : name === 'gemini-2.0-flash' ? 'GEMINI' : 'DEEPSEEK';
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

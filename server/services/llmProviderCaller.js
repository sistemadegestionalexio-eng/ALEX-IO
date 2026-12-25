// llmProviderCaller.js -- 1 septiembre 2026
//
// Consolida el patrón "Claude Sonnet 5 primero, OpenAI gpt-4o-mini como
// respaldo" (y, en algunos casos, DeepSeek como tercer respaldo) que
// estaba duplicado A MANO en 7 lugares distintos del proyecto:
// promptConsensusService.js, promptCritiqueService.js,
// promptSynthesisService.js, promptRefinementService.js,
// followUpAgentService.js (x2: draftFollowUpMessage/classifyChurnRisk), y
// el Shadow Audit de alexBrain.js (que ni siquiera tenía el respaldo de
// OpenAI). Deuda técnica identificada y resuelta con calma, antes de que
// se volviera dolorosa el día que hiciera falta cambiar algo urgente (un
// modelo deprecado, un timeout) en los 7 lugares a la vez.
//
// Diseño: expone los llamadores CRUDOS de cada proveedor (una sola
// implementación real de "cómo se llama a Claude/OpenAI/DeepSeek/Gemini"),
// más un orquestador genérico de fallback secuencial para el caso más
// común (probar proveedores en orden hasta que uno responda). Los sitios
// que necesitan un patrón DISTINTO (ej. promptConsensusService.js llama a
// 2 proveedores EN PARALELO y combina lo mejor de cada uno,
// promptCritiqueService.js llama a 3 EN PARALELO) siguen con su propia
// orquestación -- lo que consolidan acá es solo la llamada HTTP cruda,
// para no tener 7 copias ligeramente distintas del mismo payload.

const axios = require('axios');
const circuitBreaker = require('./circuitBreaker');
const { MODELS } = require('../config/aiModels');

const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const DEEPSEEK_KEY = (process.env.DEEPSEEK_API_KEY || '').trim();
const GEMINI_KEY = (process.env.GEMINI_API_KEY || process.env.GENAI_API_KEY || process.env.GOOGLE_API_KEY || '').replace(/['"]/g, '').trim();
const OPENROUTER_KEY = (process.env.OPENROUTER_API_KEY || '').trim();

function stripJsonFences(text) {
    return (text || '').trim().replace(/^```(json)?\n?/i, '').replace(/\n?```$/i, '').trim();
}

/** Claude Sonnet 5 (o el modelo que se pase en `model`, ej. MODELS.CLAUDE_FAST
 * para un gate síncrono bloqueante que necesita baja latencia/costo), vía
 * api.anthropic.com/v1/messages. Devuelve texto crudo (sin parsear),
 * recortado. Tira excepción si falla o viene vacío. */
async function callClaude(systemMsg, userPrompt, { maxTokens = 2000, timeout = 15000, thinkingDisabled = true, model = MODELS.CLAUDE } = {}) {
    if (!ANTHROPIC_KEY) throw new Error('ANTHROPIC_KEY_NOT_CONFIGURED');
    const res = await axios.post('https://api.anthropic.com/v1/messages', {
        model,
        max_tokens: maxTokens,
        ...(thinkingDisabled ? { thinking: { type: 'disabled' } } : {}),
        system: systemMsg,
        messages: [{ role: 'user', content: userPrompt }]
    }, {
        headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        timeout
    });
    const text = res.data.content?.[0]?.text;
    if (!text) throw new Error('CLAUDE_EMPTY_RESPONSE');
    return text.trim();
}

/** Extrae el texto de una respuesta de la Responses API de OpenAI.
 * `output_text` es el helper oficial (ver guía de migración de OpenAI,
 * 23 dic 2026) pero por las dudas de que algún transporte no lo arme, se
 * busca el item type:'message' en `output[]` como respaldo. */
function extractResponsesText(data) {
    if (data?.output_text) return data.output_text;
    const messageItem = (data?.output || []).find(item => item.type === 'message');
    const part = messageItem?.content?.find(c => c.type === 'output_text');
    return part?.text || '';
}

/** OpenAI (gpt-6-luna por defecto), vía api.openai.com/v1/responses (Responses
 * API -- Chat Completions quedó deprecado por OpenAI como mejor práctica,
 * migrado 23 dic 2026). Mismo contrato que callClaude.
 * Si se pasa `messages` en opts (array multi-turno completo), se usa tal
 * cual como `input` en vez de construir [{system},{user}] -- necesario para
 * funciones que arman el historial de conversación como mensajes separados
 * (ej. extractLeadInfo en alexBrain.js), no como un solo string de usuario. */
async function callOpenAI(systemMsg, userPrompt, { maxTokens, timeout = 15000, temperature, jsonMode = false, messages } = {}) {
    if (!OPENAI_KEY) throw new Error('OPENAI_KEY_NOT_CONFIGURED');
    const body = {
        model: MODELS.OPENAI_CHAT,
        input: messages || [{ role: 'system', content: systemMsg }, { role: 'user', content: userPrompt }]
    };
    if (maxTokens) body.max_output_tokens = maxTokens;
    if (temperature !== undefined) body.temperature = temperature;
    if (jsonMode) body.text = { format: { type: 'json_object' } };
    const res = await axios.post('https://api.openai.com/v1/responses', body, {
        headers: { Authorization: `Bearer ${OPENAI_KEY}` }, timeout
    });
    const text = extractResponsesText(res.data);
    if (!text) throw new Error('OPENAI_EMPTY_RESPONSE');
    return text.trim();
}

/** DeepSeek deepseek-chat, vía api.deepseek.com/v1/chat/completions (OpenAI-compatible). Mismo contrato (incluido el soporte de `messages` multi-turno). */
async function callDeepSeek(systemMsg, userPrompt, { timeout = 15000, temperature, messages } = {}) {
    if (!DEEPSEEK_KEY) throw new Error('DEEPSEEK_KEY_NOT_CONFIGURED');
    const body = {
        model: MODELS.DEEPSEEK,
        messages: messages || [{ role: 'system', content: systemMsg }, { role: 'user', content: userPrompt }]
    };
    if (temperature !== undefined) body.temperature = temperature;
    const res = await axios.post('https://api.deepseek.com/v1/chat/completions', body, {
        headers: { Authorization: `Bearer ${DEEPSEEK_KEY}` }, timeout
    });
    const text = res.data.choices?.[0]?.message?.content;
    if (!text) throw new Error('DEEPSEEK_EMPTY_RESPONSE');
    return text.trim();
}

/** Gemini gemini-3.5-flash, con un único texto de usuario ya armado (system+user combinados) -- shape distinto a los otros 3, no comparte firma. */
async function callGemini(fullUserPrompt, { timeout = 15000, jsonMode = false } = {}) {
    if (!GEMINI_KEY) throw new Error('GEMINI_KEY_NOT_CONFIGURED');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.GEMINI}:generateContent?key=${GEMINI_KEY}`;
    const payload = {
        contents: [{ role: 'user', parts: [{ text: fullUserPrompt }] }],
        generationConfig: { thinkingConfig: { thinkingBudget: 0 }, ...(jsonMode ? { responseMimeType: 'application/json' } : {}) }
    };
    const res = await axios.post(url, payload, { timeout });
    const text = res.data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('GEMINI_EMPTY_RESPONSE');
    return text.trim();
}

/** OpenRouter 'openrouter/auto' (su propio router elige el modelo disponible), vía openrouter.ai/api/v1/chat/completions (OpenAI-compatible). Mismo contrato que callOpenAI/callDeepSeek -- red de contención final si Claude/OpenAI/DeepSeek fallan todos (cuenta/facturación separada de las 3). */
async function callOpenRouter(systemMsg, userPrompt, { maxTokens, timeout = 15000, temperature, jsonMode = false, messages } = {}) {
    if (!OPENROUTER_KEY) throw new Error('OPENROUTER_KEY_NOT_CONFIGURED');
    const body = {
        model: MODELS.OPENROUTER,
        messages: messages || [{ role: 'system', content: systemMsg }, { role: 'user', content: userPrompt }]
    };
    if (maxTokens) body.max_tokens = maxTokens;
    if (temperature !== undefined) body.temperature = temperature;
    if (jsonMode) body.response_format = { type: 'json_object' };
    const res = await axios.post('https://openrouter.ai/api/v1/chat/completions', body, {
        headers: { Authorization: `Bearer ${OPENROUTER_KEY}`, 'HTTP-Referer': 'https://alexio.online', 'X-Title': 'ALEX IO' },
        timeout
    });
    const text = res.data.choices?.[0]?.message?.content;
    if (!text) throw new Error('OPENROUTER_EMPTY_RESPONSE');
    return text.trim();
}

const RAW_CALLERS = {
    [MODELS.CLAUDE]: { fn: callClaude, breaker: 'CLAUDE' },
    [MODELS.OPENAI_CHAT]: { fn: callOpenAI, breaker: 'OPENAI' },
    [MODELS.DEEPSEEK]: { fn: callDeepSeek, breaker: 'DEEPSEEK' },
    [MODELS.OPENROUTER]: { fn: callOpenRouter, breaker: 'OPENROUTER' }
};

/**
 * Orquestador genérico de fallback SECUENCIAL -- prueba cada candidato en
 * orden hasta que uno responda. Para el patrón "probar 2-3 EN PARALELO"
 * (consenso, crítica), los callers de arriba se usan directo sin pasar
 * por acá.
 * @param {Array<'claude-sonnet-5'|'gpt-4o-mini'|'deepseek-chat'>} candidates
 * @returns {Promise<{provider:string, text:string}|null>} null si todos fallan
 */
async function callSequentialFallback(candidates, systemMsg, userPrompt, opts = {}) {
    for (const name of candidates) {
        const entry = RAW_CALLERS[name];
        if (!entry) continue;
        if (!circuitBreaker.isAvailable(entry.breaker)) continue;
        try {
            const text = await entry.fn(systemMsg, userPrompt, opts);
            circuitBreaker.recordSuccess(entry.breaker);
            return { provider: name, text };
        } catch (err) {
            circuitBreaker.recordFailure(entry.breaker, err.response?.data?.error?.message || err.message);
        }
    }
    return null;
}

module.exports = { callClaude, callOpenAI, callDeepSeek, callGemini, callOpenRouter, callSequentialFallback, stripJsonFences };

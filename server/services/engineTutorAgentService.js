/**
 * server/services/engineTutorAgentService.js
 *
 * Loop de conversación con tools para el producto "tutor" de la API
 * motor (Etapa 2) -- clon de engineCoachAgentService.js, usando
 * engineTutorTools.js en vez de engineCoachTools.js. Mismas 3
 * decisiones de diseño que el coach: toolCalls devueltos en el
 * resultado, tokensIn/tokensOut separados, store:false + user
 * pseudónimo + timeout de 25s en cada llamada (ver comentario completo
 * en engineCoachAgentService.js).
 */

const OpenAI = require('openai');
const { getEngineTutorToolDefinitions, executeEngineTutorTool } = require('./engineTutorTools');
const { MODELS } = require('../config/aiModels');

const OPENAI_TIMEOUT_MS = 25000;

const openai = process.env.OPENAI_API_KEY
    ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: OPENAI_TIMEOUT_MS })
    : null;

const STUDENT_ENABLE_DEEPSEEK = process.env.STUDENT_ENABLE_DEEPSEEK === 'true';
let deepseekClient = null;
if (STUDENT_ENABLE_DEEPSEEK && process.env.DEEPSEEK_API_KEY) {
    deepseekClient = new OpenAI({
        apiKey: process.env.DEEPSEEK_API_KEY,
        baseURL: 'https://api.deepseek.com',
        timeout: OPENAI_TIMEOUT_MS
    });
}

const circuitBreaker = require('./circuitBreaker');
const { trackAIUsage } = require('./aiCostTracker');

async function getEngineTutorCandidates() {
    const candidates = [];
    if (openai && circuitBreaker.isAvailable('OPENAI')) {
        candidates.push({ client: openai, provider: 'OPENAI', model: MODELS.OPENAI_CHAT });
    }
    if (deepseekClient && circuitBreaker.isAvailable('DEEPSEEK')) {
        candidates.push({ client: deepseekClient, provider: 'DEEPSEEK', model: MODELS.DEEPSEEK });
    }
    return candidates;
}

async function runEngineTutorLoopWithClient({ client, provider, model, tools, baseMessages, context }) {
    const messages = [...baseMessages];
    let tokensIn = 0;
    let tokensOut = 0;
    const toolCalls = [];

    for (let i = 0; i < 4; i++) {
        const completion = await client.chat.completions.create({
            model,
            messages,
            tools,
            tool_choice: 'auto',
            store: false,
            user: context.studentRef
        });
        tokensIn += completion.usage?.prompt_tokens || 0;
        tokensOut += completion.usage?.completion_tokens || 0;
        const assistantMsg = completion.choices[0].message;
        messages.push(assistantMsg);

        if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
            return { text: assistantMsg.content || '', tokensIn, tokensOut, toolCalls, provider, model };
        }

        for (const toolCall of assistantMsg.tool_calls) {
            let args = {};
            try { args = JSON.parse(toolCall.function.arguments || '{}'); } catch (_) { /* leave args empty */ }
            const result = await executeEngineTutorTool(toolCall.function.name, args, context);
            toolCalls.push({ name: toolCall.function.name, args, result });
            messages.push({ role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) });
        }
    }

    return {
        text: 'Dejame pensar eso un segundo más -- ¿podés repetir tu última respuesta?',
        tokensIn, tokensOut, toolCalls, provider, model
    };
}

/**
 * @param {object} params
 * @param {string} params.systemPrompt
 * @param {Array} params.history -- [{role, content}]
 * @param {string} params.userMsg
 * @param {string} params.tenantId
 * @param {string} params.studentRef -- seudónimo opaco, nunca PII
 * @param {string} params.trackOrLanguage -- código de idioma
 * @param {string} [params.sessionId] -- ver comentario en engineCoachAgentService.js
 * @param {string} [params.orgRef] -- ver comentario en engineCoachAgentService.js
 */
async function runEngineTutorLoop({ systemPrompt, history, userMsg, tenantId, studentRef, trackOrLanguage, sessionId, orgRef }) {
    const tools = getEngineTutorToolDefinitions();
    const baseMessages = [
        { role: 'system', content: systemPrompt },
        ...(history || []).slice(-20).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || h.text || '' })),
        { role: 'user', content: userMsg }
    ];

    const context = { tenantId, studentRef, trackOrLanguage };

    const candidates = await getEngineTutorCandidates();
    if (candidates.length === 0) throw new Error('NO_TOOL_PROVIDER_AVAILABLE');

    let lastErr = null;
    for (const candidate of candidates) {
        try {
            const result = await runEngineTutorLoopWithClient({ ...candidate, tools, baseMessages, context });
            circuitBreaker.recordSuccess(candidate.provider);
            try {
                trackAIUsage({
                    tenantId, instanceId: sessionId, orgRef,
                    provider: result.provider, model: result.model,
                    tokensIn: result.tokensIn, tokensOut: result.tokensOut
                });
            } catch (e) {
                console.warn('[EngineTutorAgent] No se pudo trackear el costo de IA:', e.message);
            }
            return result;
        } catch (err) {
            lastErr = err;
            circuitBreaker.recordFailure(candidate.provider, err.message);
            console.warn(`⚠️ [EngineTutorAgent] Proveedor ${candidate.provider} falló${candidates.length > 1 ? ', probando el siguiente' : ''}:`, err.message);
        }
    }
    throw lastErr || new Error('ALL_TOOL_PROVIDERS_FAILED');
}

module.exports = { runEngineTutorLoop };

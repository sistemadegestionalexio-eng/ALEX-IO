/**
 * server/services/engineCoachAgentService.js
 *
 * Loop de conversación con tools para la API motor -- clon de
 * interviewCoachAgentService.js, con 3 diferencias reales pedidas en el
 * diseño (ver plan en elegant-pondering-babbage.md):
 * 1. Devuelve toolCalls (detalle de qué tool se llamó y con qué
 *    resultado), no solo el texto final -- Puentes Globales necesita
 *    saber si hubo report_mistake/mark_round_complete en el turno para
 *    construir evaluacion_del_turno sin una llamada extra a la IA.
 * 2. tokensIn/tokensOut separados (antes un solo total) -- necesario
 *    para medir costo real por dirección, no solo un número agregado.
 * 3. store:false + user pseudónimo + timeout de 25s en cada llamada --
 *    store:false porque OpenAI no debe persistir nada de este tráfico
 *    (GDPR, ver informe de diseño); el `user` pseudónimo (studentRef,
 *    nunca PII) ayuda a OpenAI a mitigar abuso sin identificar a nadie
 *    real; el timeout evita que una sesión del motor quede colgada más
 *    de lo que el caller (Puentes Globales) va a esperar.
 */

const OpenAI = require('openai');
const { getEngineCoachToolDefinitions, executeEngineCoachTool } = require('./engineCoachTools');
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

async function getEngineCoachCandidates() {
    const candidates = [];
    if (openai && circuitBreaker.isAvailable('OPENAI')) {
        candidates.push({ client: openai, provider: 'OPENAI', model: MODELS.OPENAI_CHAT });
    }
    if (deepseekClient && circuitBreaker.isAvailable('DEEPSEEK')) {
        candidates.push({ client: deepseekClient, provider: 'DEEPSEEK', model: MODELS.DEEPSEEK });
    }
    return candidates;
}

async function runEngineCoachLoopWithClient({ client, provider, model, tools, baseMessages, context }) {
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
            const result = await executeEngineCoachTool(toolCall.function.name, args, context);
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
 * @param {string} params.trackOrLanguage
 * @param {string} [params.sessionId] -- 4 oct 2026 (Etapa 3): engine_sessions.id,
 *   usado como instanceId en ai_usage_logs para poder medir costo real por
 *   proveedor/turno (antes de esto, el costo de los turnos del motor nunca
 *   se trackeaba -- solo la rúbrica final de /end).
 * @param {string} [params.orgRef] -- org_ref de marca blanca del caller, para
 *   agregar costo por organización en GET /usage.
 */
async function runEngineCoachLoop({ systemPrompt, history, userMsg, tenantId, studentRef, trackOrLanguage, sessionId, orgRef }) {
    const tools = getEngineCoachToolDefinitions();
    const baseMessages = [
        { role: 'system', content: systemPrompt },
        ...(history || []).slice(-20).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || h.text || '' })),
        { role: 'user', content: userMsg }
    ];

    const context = { tenantId, studentRef, trackOrLanguage };

    const candidates = await getEngineCoachCandidates();
    if (candidates.length === 0) throw new Error('NO_TOOL_PROVIDER_AVAILABLE');

    let lastErr = null;
    for (const candidate of candidates) {
        try {
            const result = await runEngineCoachLoopWithClient({ ...candidate, tools, baseMessages, context });
            circuitBreaker.recordSuccess(candidate.provider);
            try {
                trackAIUsage({
                    tenantId, instanceId: sessionId, orgRef,
                    provider: result.provider, model: result.model,
                    tokensIn: result.tokensIn, tokensOut: result.tokensOut
                });
            } catch (e) {
                console.warn('[EngineCoachAgent] No se pudo trackear el costo de IA:', e.message);
            }
            return result;
        } catch (err) {
            lastErr = err;
            circuitBreaker.recordFailure(candidate.provider, err.message);
            console.warn(`⚠️ [EngineCoachAgent] Proveedor ${candidate.provider} falló${candidates.length > 1 ? ', probando el siguiente' : ''}:`, err.message);
        }
    }
    throw lastErr || new Error('ALL_TOOL_PROVIDERS_FAILED');
}

module.exports = { runEngineCoachLoop };

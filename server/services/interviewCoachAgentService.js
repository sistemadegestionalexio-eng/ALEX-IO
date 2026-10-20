/**
 * server/services/interviewCoachAgentService.js
 *
 * Loop de conversación con tools para el tenant "coach de entrevistas
 * laborales" -- clon de tutorAgentService.js (ya clonado a su vez de
 * runBookingAgentLoop()), mismo criterio de "cada feature su propio
 * archivo" ya aplicado 4 veces en este proyecto.
 */

const OpenAI = require('openai');
const { getInterviewToolDefinitions, executeInterviewTool } = require('./interviewCoachTools');
const { MODELS } = require('../config/aiModels');

const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

// 3 oct 2026 (investigación de integración con Puentes Globales) -- ver
// comentario completo en tutorAgentService.js. Mismo interruptor, mismo
// default apagado: DeepSeek (servidores en China) no debe recibir
// conversaciones de alumnos de la UE sin un interruptor explícito.
const STUDENT_ENABLE_DEEPSEEK = process.env.STUDENT_ENABLE_DEEPSEEK === 'true';
let deepseekClient = null;
if (STUDENT_ENABLE_DEEPSEEK && process.env.DEEPSEEK_API_KEY) {
    deepseekClient = new OpenAI({ apiKey: process.env.DEEPSEEK_API_KEY, baseURL: 'https://api.deepseek.com' });
}

const circuitBreaker = require('./circuitBreaker');

async function getInterviewToolCandidates() {
    const candidates = [];
    if (openai && circuitBreaker.isAvailable('OPENAI')) {
        candidates.push({ client: openai, provider: 'OPENAI', model: MODELS.OPENAI_CHAT });
    }
    if (deepseekClient && circuitBreaker.isAvailable('DEEPSEEK')) {
        candidates.push({ client: deepseekClient, provider: 'DEEPSEEK', model: MODELS.DEEPSEEK });
    }
    return candidates;
}

async function runInterviewAgentLoopWithClient({ client, provider, model, tools, baseMessages, tenantId }) {
    const messages = [...baseMessages];
    let totalTokens = 0;

    for (let i = 0; i < 4; i++) {
        const completion = await client.chat.completions.create({ model, messages, tools, tool_choice: 'auto' });
        totalTokens += completion.usage?.total_tokens || 0;
        const assistantMsg = completion.choices[0].message;
        messages.push(assistantMsg);

        if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
            return { text: assistantMsg.content || '', tokens: totalTokens, provider, model };
        }

        for (const toolCall of assistantMsg.tool_calls) {
            let args = {};
            try { args = JSON.parse(toolCall.function.arguments || '{}'); } catch (_) { /* leave args empty */ }
            const result = await executeInterviewTool(toolCall.function.name, args, { tenantId });
            messages.push({ role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) });
        }
    }

    return { text: 'Dejame pensar eso un segundo más -- ¿podés repetir tu última respuesta?', tokens: totalTokens, provider, model };
}

/**
 * @param {object} params
 * @param {string} params.systemPrompt -- prompt base del coach (personalidad + instrucción fija de usar report_mistake)
 * @param {Array} params.history -- [{role, content}]
 * @param {string} params.userMsg
 * @param {string} params.tenantId
 * @param {string} params.studentId
 */
async function runInterviewAgentLoop({ systemPrompt, history, userMsg, tenantId, studentId }) {
    const tools = getInterviewToolDefinitions();
    const baseMessages = [
        { role: 'system', content: systemPrompt },
        ...(history || []).slice(-20).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || h.text || '' })),
        { role: 'user', content: userMsg }
    ];

    const candidates = await getInterviewToolCandidates();
    if (candidates.length === 0) throw new Error('NO_TOOL_PROVIDER_AVAILABLE');

    let lastErr = null;
    for (const candidate of candidates) {
        try {
            const result = await runInterviewAgentLoopWithClient({ ...candidate, tools, baseMessages, tenantId, studentId });
            circuitBreaker.recordSuccess(candidate.provider);
            return result;
        } catch (err) {
            lastErr = err;
            circuitBreaker.recordFailure(candidate.provider, err.message);
            console.warn(`⚠️ [InterviewCoachAgent] Proveedor ${candidate.provider} falló${candidates.length > 1 ? ', probando el siguiente' : ''}:`, err.message);
        }
    }
    throw lastErr || new Error('ALL_TOOL_PROVIDERS_FAILED');
}

module.exports = { runInterviewAgentLoop };

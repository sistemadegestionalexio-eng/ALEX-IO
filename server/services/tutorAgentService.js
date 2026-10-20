/**
 * server/services/tutorAgentService.js
 *
 * Loop de conversación con tools para el tenant "tutor de idiomas" --
 * clonado de runBookingAgentLoop() (alexBrain.js), NO de
 * dialerConversationRelayService.js (ese está atado al protocolo de
 * audio de Telnyx, irrelevante para un chat de texto web). generateResponse()
 * no acepta tools custom (hardcodeado a booking/quote adentro), así que
 * esto vive como su propio loop, con su propio "dueño de sesión" (el
 * controlador en routes/studentChat.js, mismo rol que messageRouter.js
 * cumple hoy para WhatsApp).
 *
 * Mismo tope de 4 idas y vueltas por las mismas razones que el booking:
 * no colgarse si el modelo insiste en llamar tools sin responder texto.
 */

const OpenAI = require('openai');
const { getTutorToolDefinitions, executeTutorTool } = require('./tutorTools');
const { MODELS } = require('../config/aiModels');

const openai = process.env.OPENAI_API_KEY ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) : null;

// 3 oct 2026 (investigación de integración con Puentes Globales): DeepSeek
// corre en servidores en China -- los alumnos del tutor/coach son personas
// reales de la UE, y mandarles su conversación a un proveedor fuera de
// UE/EE.UU. sin un acuerdo de procesamiento de datos es un riesgo real de
// RGPD, no solo técnico. APAGADO por defecto -- solo se habilita si alguien
// pone explícitamente STUDENT_ENABLE_DEEPSEEK=true en el entorno. Con el
// interruptor apagado (el caso de hoy), si falla OpenAI no hay a quién
// pasarle la conversación -- el loop tira un error claro (NO_TOOL_PROVIDER_AVAILABLE/
// ALL_TOOL_PROVIDERS_FAILED) en vez de filtrar el mensaje del alumno a otro
// proveedor en silencio.
const STUDENT_ENABLE_DEEPSEEK = process.env.STUDENT_ENABLE_DEEPSEEK === 'true';
let deepseekClient = null;
if (STUDENT_ENABLE_DEEPSEEK && process.env.DEEPSEEK_API_KEY) {
    deepseekClient = new OpenAI({ apiKey: process.env.DEEPSEEK_API_KEY, baseURL: 'https://api.deepseek.com' });
}

const circuitBreaker = require('./circuitBreaker');

async function getTutorToolCandidates() {
    const candidates = [];
    if (openai && circuitBreaker.isAvailable('OPENAI')) {
        candidates.push({ client: openai, provider: 'OPENAI', model: MODELS.OPENAI_CHAT });
    }
    if (deepseekClient && circuitBreaker.isAvailable('DEEPSEEK')) {
        candidates.push({ client: deepseekClient, provider: 'DEEPSEEK', model: MODELS.DEEPSEEK });
    }
    return candidates;
}

async function runTutorAgentLoopWithClient({ client, provider, model, tools, baseMessages, tenantId }) {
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
            const result = await executeTutorTool(toolCall.function.name, args, { tenantId });
            messages.push({ role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) });
        }
    }

    return { text: 'Dejame pensar eso un segundo más -- ¿podés repetir tu última respuesta?', tokens: totalTokens, provider, model };
}

/**
 * @param {object} params
 * @param {string} params.systemPrompt -- prompt base del tutor (personalidad + instrucción fija de usar report_mistake)
 * @param {Array} params.history -- [{role, content}], mismo shape que el resto del proyecto
 * @param {string} params.userMsg
 * @param {string} params.tenantId
 * @param {string} params.studentId
 */
async function runTutorAgentLoop({ systemPrompt, history, userMsg, tenantId, studentId }) {
    const tools = getTutorToolDefinitions();
    const baseMessages = [
        { role: 'system', content: systemPrompt },
        ...(history || []).slice(-20).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || h.text || '' })),
        { role: 'user', content: userMsg }
    ];

    const candidates = await getTutorToolCandidates();
    if (candidates.length === 0) throw new Error('NO_TOOL_PROVIDER_AVAILABLE');

    let lastErr = null;
    for (const candidate of candidates) {
        try {
            const result = await runTutorAgentLoopWithClient({ ...candidate, tools, baseMessages, tenantId, studentId });
            circuitBreaker.recordSuccess(candidate.provider);
            return result;
        } catch (err) {
            lastErr = err;
            circuitBreaker.recordFailure(candidate.provider, err.message);
            console.warn(`⚠️ [TutorAgent] Proveedor ${candidate.provider} falló${candidates.length > 1 ? ', probando el siguiente' : ''}:`, err.message);
        }
    }
    throw lastErr || new Error('ALL_TOOL_PROVIDERS_FAILED');
}

module.exports = { runTutorAgentLoop };

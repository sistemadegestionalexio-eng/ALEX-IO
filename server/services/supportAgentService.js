/**
 * server/services/supportAgentService.js
 *
 * Loop de function calling para el modo "soporte técnico" del Agente de
 * Voz entrante -- clon deliberado de runDialerAgentLoop()
 * (dialerAgentService.js), NO una generalización compartida: mismo
 * criterio ya aplicado 3 veces en este proyecto (booking/dialer/tutor),
 * el costo de una cuarta copia chica es menor que el riesgo de una
 * abstracción prematura que mezcle 4 dominios de negocio distintos. Ver
 * plan en elegant-pondering-babbage.md.
 */
const OpenAI = require('openai');
const { getSupportToolDefinitions, executeSupportTool } = require('./supportTools');
const { MODELS } = require('../config/aiModels');

const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const openai = OPENAI_KEY ? new OpenAI({ apiKey: OPENAI_KEY }) : null;

/**
 * @param {Object} params
 * @param {string} params.systemPrompt
 * @param {Array}  params.history
 * @param {string} params.userMsg
 * @param {string} params.tenantId
 * @param {string} params.instanceId
 * @param {string} [params.callLogId]
 */
async function runSupportAgentLoop({ systemPrompt, history, userMsg, tenantId, instanceId, callLogId }) {
    if (!openai) {
        return { text: 'No puedo continuar la llamada en este momento.', transferRequested: false };
    }

    const tools = getSupportToolDefinitions();
    const messages = [
        { role: 'system', content: systemPrompt },
        ...(history || []).slice(-20).map((h) => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || '' })),
        { role: 'user', content: userMsg }
    ];

    let transferRequested = false;
    let transferReason = null;

    for (let i = 0; i < 4; i++) {
        const completion = await openai.chat.completions.create({
            model: MODELS.OPENAI_CHAT,
            messages,
            tools,
            tool_choice: 'auto'
        });
        const assistantMsg = completion.choices[0].message;
        messages.push(assistantMsg);

        if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
            return { text: assistantMsg.content || '', transferRequested, transferReason };
        }

        for (const toolCall of assistantMsg.tool_calls) {
            let args = {};
            try { args = JSON.parse(toolCall.function.arguments || '{}'); } catch (_) { /* args vacíos */ }

            const result = await executeSupportTool(toolCall.function.name, args, { tenantId, instanceId, callLogId });
            if (result?.transfer_requested) {
                transferRequested = true;
                transferReason = result.reason;
            }
            messages.push({ role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) });
        }
    }

    return { text: 'Dejame confirmar eso y ya te sigo comentando.', transferRequested, transferReason };
}

module.exports = { runSupportAgentLoop };

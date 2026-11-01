/**
 * server/services/dialerAgentService.js
 *
 * Fases D + F del dialer saliente de IA (ver plan). Loop de function
 * calling REAL (mismo patrón que runBookingAgentLoop() en alexBrain.js,
 * gpt-4o-mini vía el SDK de OpenAI, único proveedor con tool-calling
 * confirmado y en uso en este proyecto -- bookingTools.js/quoteTools.js).
 *
 * Principio ya aplicado en el resto del proyecto para acciones
 * consecuentes: NUNCA confiar en el texto libre de la IA como prueba de
 * un resultado -- el compromiso de pago / resultado de venta se captura
 * con una tool que escribe un valor estructurado en la base real, no se
 * infiere del texto de la respuesta.
 */
const OpenAI = require('openai');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { processLeadAsync } = require('./leadProcessor');
const { MODELS } = require('../config/aiModels');
const { scoreLead } = require('./scoringService');
const { pickAvailableHumanAgent } = require('./dialerCallCenterService');

const db = () => supabaseAdmin || supabase;
const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const openai = OPENAI_KEY ? new OpenAI({ apiKey: OPENAI_KEY }) : null;

function getDialerToolDefinitions(scriptType) {
    const tools = [];

    if (scriptType === 'collections') {
        tools.push({
            type: 'function',
            function: {
                name: 'record_payment_commitment',
                description: 'Registra un compromiso de pago REAL una vez que la persona confirmó explícitamente que va a pagar, con monto y fecha. Usar solo tras confirmación explícita, nunca ante una respuesta ambigua.',
                parameters: {
                    type: 'object',
                    properties: {
                        amount: { type: 'number', description: 'Monto que la persona se comprometió a pagar' },
                        commitment_date: { type: 'string', description: 'Fecha del compromiso de pago, formato YYYY-MM-DD' }
                    },
                    required: ['amount', 'commitment_date']
                }
            }
        });
    }

    if (scriptType === 'sales') {
        tools.push({
            type: 'function',
            function: {
                name: 'record_sale_outcome',
                description: 'Registra el resultado REAL de la llamada de ventas. Usar una sola vez, al final de la conversación, con el resultado real -- nunca antes de haber conversado lo suficiente para saberlo.',
                parameters: {
                    type: 'object',
                    properties: {
                        qualified: { type: 'boolean', description: 'Si la persona es un lead calificado (tiene interés real y encaja con lo que se ofrece)' },
                        closed: { type: 'boolean', description: 'Si se cerró la venta en la llamada' },
                        next_step: { type: 'string', description: 'Próximo paso acordado, si lo hay (ej: "enviar link de pago", "llamar la semana que viene")' }
                    },
                    required: ['qualified', 'closed']
                }
            }
        });
    }

    tools.push({
        type: 'function',
        function: {
            name: 'transfer_to_human',
            description: 'Transfiere la llamada a un operador humano REAL. Usar cuando la persona lo pide explícitamente ("quiero hablar con una persona"), o cuando la situación requiere negociación/decisión que el guion no cubre (ej: la deuda es disputada, la venta requiere una condición especial).',
            parameters: {
                type: 'object',
                properties: {
                    reason: { type: 'string', description: 'Motivo breve de la transferencia' }
                },
                required: ['reason']
            }
        }
    });

    return tools;
}

async function executeDialerTool(name, args, context) {
    const { tenantId, callLogId, leadId, collectionsAccountId, scriptType } = context;

    if (name === 'record_payment_commitment') {
        const amount = Number(args.amount);
        const commitmentDate = args.commitment_date;
        if (!Number.isFinite(amount) || amount <= 0) {
            return { error: 'invalid_amount' };
        }
        if (collectionsAccountId) {
            await db().from('collections_accounts').update({
                status: 'committed',
                committed_amount: amount,
                committed_date: commitmentDate,
                updated_at: new Date().toISOString()
            }).eq('id', collectionsAccountId).eq('tenant_id', tenantId);
        }
        if (callLogId) {
            await db().from('dialer_call_log').update({
                outcome: { type: 'payment_commitment', amount, commitment_date: commitmentDate },
                updated_at: new Date().toISOString()
            }).eq('id', callLogId);
        }
        return { recorded: true, amount, commitment_date: commitmentDate };
    }

    if (name === 'record_sale_outcome') {
        const outcome = { type: 'sale_outcome', qualified: !!args.qualified, closed: !!args.closed, next_step: args.next_step || null };
        if (callLogId) {
            await db().from('dialer_call_log').update({ outcome, updated_at: new Date().toISOString() }).eq('id', callLogId);
        }
        // Mismo motor real de CRM que cualquier otro canal -- una llamada
        // de ventas calificada/cerrada también debería reflejarse como un
        // lead real, mismo criterio ya aplicado a las llamadas de voz
        // entrantes (telnyxConversationRelayService.js).
        if (tenantId && leadId) {
            try {
                await processLeadAsync(tenantId, null, leadId, [
                    { role: 'assistant', content: `[Dialer] Resultado de llamada de ventas: calificado=${outcome.qualified}, cerrado=${outcome.closed}` }
                ], 'dialer');
            } catch (_) { /* best-effort, no bloquea el resultado de la tool */ }
        }
        return { recorded: true, ...outcome };
    }

    if (name === 'transfer_to_human') {
        // 1 nov 2026: doble filtro acordado con el dueño del proyecto -- no
        // alcanza con que el agente de IA lo pida, el lead también tiene
        // que calificar por score (mismo umbral >=60 que "lead caliente",
        // ver scoringService.js) ANTES de ejecutar una transferencia real.
        // Reusa las señales de texto de scoreLead() sin el paso de
        // clasificación HOT/WARM/COLD (requeriría otra llamada a IA, no
        // justificable en mitad de una llamada en curso) -- base 'COLD' a
        // propósito, conservador: solo suma por señales REALES detectadas
        // en lo que la persona dijo.
        const scoreResult = scoreLead(context.history || [], 'COLD');
        if (scoreResult.score < 60) {
            return { transfer_requested: false, qualifies: false, score: scoreResult.score, reason: 'lead_not_qualified_yet' };
        }

        const agent = await pickAvailableHumanAgent(tenantId);
        if (!agent) {
            return { transfer_requested: false, qualifies: true, reason: 'no_human_agent_available' };
        }

        if (callLogId) {
            await db().from('dialer_call_log').update({ transferred_to_human: true, updated_at: new Date().toISOString() }).eq('id', callLogId);
        }
        return { transfer_requested: true, agentPhone: agent.phone_number, agentName: agent.name, reason: args.reason || 'sin especificar' };
    }

    return { error: `unknown_tool_${name}` };
}

/**
 * Loop de function calling -- mismo patrón de 4 iteraciones que
 * runBookingAgentLoop() en alexBrain.js. Devuelve `transferRequested:true`
 * si la IA invocó transfer_to_human -- el caller (dialerConversationRelayService.js)
 * es responsable de ejecutar el comando REAL de transferencia de Telnyx
 * (Fase F, ver ese archivo -- comando no confirmado todavía contra
 * Telnyx real).
 */
async function runDialerAgentLoop({ systemPrompt, history, userMsg, tenantId, scriptType, callLogId, leadId, collectionsAccountId }) {
    if (!openai) {
        return { text: 'No puedo continuar la llamada en este momento.', transferRequested: false };
    }

    const tools = getDialerToolDefinitions(scriptType);
    const messages = [
        { role: 'system', content: systemPrompt },
        ...(history || []).slice(-20).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || '' })),
        { role: 'user', content: userMsg }
    ];

    let transferRequested = false;
    let transferReason = null;
    let transferAgentPhone = null;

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
            return { text: assistantMsg.content || '', transferRequested, transferReason, transferAgentPhone };
        }

        for (const toolCall of assistantMsg.tool_calls) {
            let args = {};
            try { args = JSON.parse(toolCall.function.arguments || '{}'); } catch (_) { /* args vacíos */ }

            // `history` (más el mensaje actual del usuario) viaja en el
            // contexto SOLO para que transfer_to_human pueda puntuar al
            // lead antes de decidir -- ver comentario en executeDialerTool.
            const result = await executeDialerTool(toolCall.function.name, args, {
                tenantId, callLogId, leadId, collectionsAccountId, scriptType,
                history: [...(history || []), { role: 'user', content: userMsg }]
            });
            if (result?.transfer_requested) {
                transferRequested = true;
                transferReason = result.reason;
                transferAgentPhone = result.agentPhone || null;
            }
            // El resultado estructurado (incluye si realmente califica y si
            // hubo agente disponible) vuelve a la IA como mensaje 'tool' --
            // así la respuesta hablada que arma a continuación refleja lo
            // que de verdad va a pasar, en vez de prometer una
            // transferencia que el sistema no puede cumplir (bug real
            // confirmado el 1 nov 2026 contra una llamada real a Gabriel).
            messages.push({ role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) });
        }
    }

    return { text: 'Dejame confirmar eso y ya te sigo comentando.', transferRequested, transferReason, transferAgentPhone };
}

module.exports = { getDialerToolDefinitions, executeDialerTool, runDialerAgentLoop };

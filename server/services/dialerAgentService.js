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
const { logAgentAction } = require('../utils/agentActionLog');

const db = () => supabaseAdmin || supabase;
const OPENAI_KEY = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
const openai = OPENAI_KEY ? new OpenAI({ apiKey: OPENAI_KEY }) : null;

// 18 nov 2026 (A18, verdict del dueño): log-no-throw está bien acá (estas
// escrituras corren en medio de una llamada de voz en curso -- no se
// puede cortar la llamada por un fallo de bookkeeping), PERO solo un
// console.error significa que el dialer puede derivar en silencio si
// esto empieza a fallar seguido. Se engancha al mismo contador/alerta
// real que ya existe para el resto del proyecto (observability.js,
// trackEvent -- dispara sendAlert() si la tasa de error pasa el 50% en
// las últimas 10 llamadas). require() perezoso: observability.js
// registra un cron.schedule() a nivel de módulo, no conviene cargarlo
// en el require-chain de este archivo solo para esto.
function trackDialerWriteError(tenantId, err) {
    try {
        const { trackEvent } = require('./observability');
        trackEvent({
            instance_id: 'dialer-agent',
            channel: 'dialer',
            status: 'error',
            error_message: err?.message || String(err),
            tenant_id: tenantId || null
        });
    } catch (e) {
        console.warn('[DialerAgent] No se pudo registrar el error en observability:', e.message);
    }
}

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
            // 18 nov 2026 (A18, tanda 1): este update nunca chequeaba
            // `error` -- registra un MONTO de pago comprometido durante una
            // llamada real de cobranza, adyacente a dinero aunque viva en
            // código de dialer. No se tira hacia arriba (esto corre en
            // medio de una llamada de voz en curso -- un fallo de base acá
            // no debe cortar la llamada), pero ahora SÍ se loguea fuerte en
            // vez de desaparecer en silencio.
            try {
                const { error: commitErr } = await db().from('collections_accounts').update({
                    status: 'committed',
                    committed_amount: amount,
                    committed_date: commitmentDate,
                    updated_at: new Date().toISOString()
                }).eq('id', collectionsAccountId).eq('tenant_id', tenantId);
                if (commitErr) throw commitErr;
            } catch (err) {
                console.error('[DialerAgent] No se pudo registrar el compromiso de pago en collections_accounts:', {
                    message: err?.message, code: err?.code, details: err?.details, hint: err?.hint,
                    collectionsAccountId, tenantId, amount, commitmentDate
                });
                trackDialerWriteError(tenantId, err);
            }
        }
        if (callLogId) {
            // 18 nov 2026 (A18, tanda 1 -- hallado por el test guardia, no
            // estaba en el audit original): mismo patrón que
            // collections_accounts arriba, fire-and-forget sin chequear
            // error.
            const { error: outcomeErr } = await db().from('dialer_call_log').update({
                outcome: { type: 'payment_commitment', amount, commitment_date: commitmentDate },
                updated_at: new Date().toISOString()
            }).eq('id', callLogId);
            if (outcomeErr) {
                console.error('[DialerAgent] No se pudo guardar el outcome payment_commitment en dialer_call_log:', {
                    message: outcomeErr?.message, code: outcomeErr?.code, details: outcomeErr?.details, hint: outcomeErr?.hint, callLogId
                });
                trackDialerWriteError(tenantId, outcomeErr);
            }
        }
        logAgentAction({ tenantId, agentName: 'dialer', actionType: 'payment_commitment', summary: `Compromiso de pago: $${amount} para ${commitmentDate}`, metadata: { amount, commitmentDate, callLogId } });
        return { recorded: true, amount, commitment_date: commitmentDate };
    }

    if (name === 'record_sale_outcome') {
        const outcome = { type: 'sale_outcome', qualified: !!args.qualified, closed: !!args.closed, next_step: args.next_step || null };
        if (callLogId) {
            // 18 nov 2026 (A18, tanda 1 -- hallado por el test guardia).
            const { error: outcomeErr } = await db().from('dialer_call_log').update({ outcome, updated_at: new Date().toISOString() }).eq('id', callLogId);
            if (outcomeErr) {
                console.error('[DialerAgent] No se pudo guardar el outcome sale_outcome en dialer_call_log:', {
                    message: outcomeErr?.message, code: outcomeErr?.code, details: outcomeErr?.details, hint: outcomeErr?.hint, callLogId
                });
                trackDialerWriteError(tenantId, outcomeErr);
            }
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
        logAgentAction({ tenantId, agentName: 'dialer', actionType: 'sale_outcome', summary: `Resultado de venta: calificado=${outcome.qualified}, cerrado=${outcome.closed}`, metadata: { callLogId, ...outcome } });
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
            // 18 nov 2026 (A18, tanda 1 -- hallado por el test guardia).
            const { error: transferErr } = await db().from('dialer_call_log').update({ transferred_to_human: true, updated_at: new Date().toISOString() }).eq('id', callLogId);
            if (transferErr) {
                console.error('[DialerAgent] No se pudo marcar transferred_to_human en dialer_call_log:', {
                    message: transferErr?.message, code: transferErr?.code, details: transferErr?.details, hint: transferErr?.hint, callLogId
                });
                trackDialerWriteError(tenantId, transferErr);
            }
        }
        logAgentAction({ tenantId, agentName: 'dialer', actionType: 'transfer_to_human', summary: `Transferido a ${agent.name}: ${args.reason || 'sin especificar'}`, metadata: { callLogId, score: scoreResult.score } });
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
async function runDialerAgentLoop({ systemPrompt, history, userMsg, tenantId, scriptType, callLogId, leadId, collectionsAccountId, onToken }) {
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
        // 4 nov 2026 (pedido del dueño -- latencia percibida en llamada
        // real): streamear SOLO el turno final (sin tool_calls) -- ese es
        // el único que se lee en voz alta. Los turnos intermedios con
        // tool_calls no se pueden streamear igual (hay que juntar el JSON
        // completo de los argumentos antes de poder ejecutar la tool), así
        // que esos siguen sin streaming, sin cambio de comportamiento.
        const completion = await openai.chat.completions.create({
            model: MODELS.OPENAI_CHAT,
            messages,
            tools,
            tool_choice: 'auto',
            stream: !!onToken
        });

        if (!onToken) {
            const assistantMsg = completion.choices[0].message;
            messages.push(assistantMsg);

            if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
                return { text: assistantMsg.content || '', transferRequested, transferReason, transferAgentPhone };
            }
            await runDialerToolCalls(assistantMsg.tool_calls, messages, { tenantId, callLogId, leadId, collectionsAccountId, scriptType, history, userMsg },
                (flags) => { if (flags.transferRequested) { transferRequested = true; transferReason = flags.transferReason; transferAgentPhone = flags.transferAgentPhone; } });
            continue;
        }

        // Con stream:true no sabemos de antemano si va a haber tool_calls
        // o texto final -- se junta el stream completo primero (deltas de
        // contenido y de tool_calls por separado) y SOLO si termina siendo
        // texto puro (sin tool_calls) se reproduce lo ya acumulado vía
        // onToken a medida que llega, igual que si fuera en vivo -- el
        // overhead real es bajísimo (los deltas llegan en milisegundos),
        // la latencia que importa (esperar 4 iteraciones de tool calling)
        // no cambia, pero evita mandar la respuesta hablada entera de una,
        // que era el cuello de botella real reportado en la llamada de prueba.
        let accContent = '';
        const toolCallsAcc = [];
        for await (const chunk of completion) {
            const delta = chunk.choices?.[0]?.delta;
            if (!delta) continue;
            if (delta.content) {
                accContent += delta.content;
                onToken(delta.content);
            }
            if (delta.tool_calls) {
                for (const tc of delta.tool_calls) {
                    if (!toolCallsAcc[tc.index]) toolCallsAcc[tc.index] = { id: tc.id, type: 'function', function: { name: '', arguments: '' } };
                    if (tc.id) toolCallsAcc[tc.index].id = tc.id;
                    if (tc.function?.name) toolCallsAcc[tc.index].function.name += tc.function.name;
                    if (tc.function?.arguments) toolCallsAcc[tc.index].function.arguments += tc.function.arguments;
                }
            }
        }

        if (toolCallsAcc.length === 0) {
            messages.push({ role: 'assistant', content: accContent });
            return { text: accContent, transferRequested, transferReason, transferAgentPhone, streamed: true };
        }

        // Hubo tool_calls -- lo que ya se mandó por onToken no se puede
        // "retirar" de la llamada real, pero esto solo pasa si el modelo
        // arranca un turno con intención de usar una tool (nunca mezcla
        // texto hablado real con una tool_call en el mismo turno en la
        // práctica de este proyecto, mismo supuesto que ya vale para el
        // resto del loop sin streaming).
        messages.push({ role: 'assistant', content: accContent || null, tool_calls: toolCallsAcc });
        await runDialerToolCalls(toolCallsAcc, messages, { tenantId, callLogId, leadId, collectionsAccountId, scriptType, history, userMsg },
            (flags) => { if (flags.transferRequested) { transferRequested = true; transferReason = flags.transferReason; transferAgentPhone = flags.transferAgentPhone; } });
    }

    return { text: 'Dejame confirmar eso y ya te sigo comentando.', transferRequested, transferReason, transferAgentPhone };
}

// Extraído del loop (4 nov 2026, al agregar streaming) para poder llamarlo
// tanto desde la rama sin streaming como desde la rama con streaming, sin
// duplicar la lógica de ejecución de tools. Comportamiento idéntico al
// bloque original -- solo cambió de lugar.
async function runDialerToolCalls(toolCalls, messages, context, setFlags) {
    const { tenantId, callLogId, leadId, collectionsAccountId, scriptType, history, userMsg } = context;
    let transferRequested = false, transferReason = null, transferAgentPhone = null;

    for (const toolCall of toolCalls) {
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

    // Monotónico a propósito -- un `transfer_to_human` ya detectado en una
    // iteración anterior del loop de 4 no debe "des-pedirse" porque esta
    // iteración no volvió a invocar la tool (mismo comportamiento que el
    // código original, donde las 3 variables se declaraban una sola vez
    // afuera del loop y solo se ponían en true, nunca se reseteaban).
    setFlags({ transferRequested, transferReason, transferAgentPhone });
}

module.exports = { getDialerToolDefinitions, executeDialerTool, runDialerAgentLoop };

/**
 * server/services/dialerConversationRelayService.js
 *
 * WebSocket de Conversation Relay dedicado al dialer saliente -- mismo
 * protocolo real de Telnyx ya confirmado y en uso en
 * telnyxConversationRelayService.js (frames setup/prompt/interrupt/dtmf/
 * error <-> text/play/sendDigits/language/end), pero en un path e
 * instancia de WebSocketServer SEPARADOS para no tocar ni arriesgar el
 * Agente de Voz entrante ya verificado en producción.
 *
 * El "cerebro" acá NO es generateResponse() (el cascade de chat general,
 * con su prompt de ventas de demo y sus compliance gates de texto) --
 * es runDialerAgentLoop() (dialerAgentService.js), con el guion propio
 * del tenant por scriptType y las tools de resultado estructurado.
 *
 * ⚠️ Fase F (transferencia a un humano) -- todavía no ejecuta el comando
 * real de Telnyx (POST /v2/calls/{call_control_id}/actions/transfer),
 * solo lo deja logueado y marcado en dialer_call_log -- ver comentario en
 * handleTransferRequest() más abajo. Mismo criterio de honestidad que el
 * resto del proyecto de voz: confirmar contra una llamada real antes de
 * ejecutarlo de verdad.
 */
const { WebSocketServer } = require('ws');
const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { runDialerAgentLoop } = require('./dialerAgentService');
const { detectVoiceAccessibilitySignal, ACCESSIBILITY_INSTRUCTION } = require('./voiceAccessibilityIntent');
const { TELNYX_API_BASE, authHeaders } = require('./telnyxProvisioningCore');
const { verifyRelayToken } = require('./telnyxRelayToken');

const db = () => supabaseAdmin || supabase;
const DIALER_RELAY_WS_PATH = '/api/telnyx/dialer/stream';

// 1 nov 2026: se busca por `callSid` (el ID que outboundDialerService.js
// SÍ pudo guardar al originar la llamada, en la columna `call_control_id`
// -- ver comentario ahí) y no por `callControlId` -- ese ID real de Telnyx
// recién se conoce con este mismo frame `setup`, nunca antes.
async function findCallLogRow(callSid) {
    if (!callSid) return null;
    const { data } = await db()
        .from('dialer_call_log')
        .select('id, tenant_id, script_type, lead_id, collections_account_id')
        .eq('call_control_id', callSid)
        .maybeSingle();
    return data || null;
}

async function loadTenantScript(tenantId, scriptType) {
    const column = scriptType === 'collections' ? 'dialer_collections_prompt' : 'dialer_sales_prompt';
    const { data } = await db()
        .from('business_settings')
        .select(column)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    return data?.[column] || null;
}

/**
 * ⚠️ NO CONFIRMADO contra Telnyx real -- Call Control API:
 * `POST /v2/calls/{call_control_id}/actions/record_start`. Se dispara
 * SOLO cuando `dialerContext.record === true` (ver nota en
 * outboundDialerService.js/telnyxDialerRelay.js) -- caso puntual con
 * consentimiento real del dueño de la cuenta, que es también el
 * destinatario de la llamada. No usar para llamadas a terceros.
 */
async function startRecording(callControlId) {
    if (!callControlId) return { started: false, reason: 'missing_call_control_id' };
    try {
        await axios.post(`${TELNYX_API_BASE}/calls/${callControlId}/actions/record_start`, {
            format: 'mp3',
            channels: 'dual'
        }, { headers: authHeaders(), timeout: 15000 });
        return { started: true };
    } catch (err) {
        console.error('[DialerRelay] Error iniciando grabación:', err.response?.data || err.message);
        return { started: false, reason: err.response?.data?.errors?.[0]?.detail || err.message };
    }
}

/**
 * ⚠️ NO CONFIRMADO contra Telnyx real -- el Call Control API de Telnyx
 * expone `POST /v2/calls/{call_control_id}/actions/transfer`, pero nunca
 * se probó en este proyecto. Se implementa el llamado real (no un stub)
 * para que quede listo, pero la primera llamada real de prueba es un
 * paso obligatorio antes de confiar en esto en producción.
 */
async function handleTransferRequest(callControlId, transferPhoneNumber) {
    if (!callControlId || !transferPhoneNumber) return { transferred: false, reason: 'missing_params' };
    try {
        await axios.post(`${TELNYX_API_BASE}/calls/${callControlId}/actions/transfer`, {
            to: transferPhoneNumber
        }, { headers: authHeaders(), timeout: 15000 });
        return { transferred: true };
    } catch (err) {
        console.error('[DialerRelay] Error transfiriendo llamada a humano:', err.response?.data || err.message);
        return { transferred: false, reason: err.message };
    }
}

// noServer:true a propósito -- ver el comentario largo en
// telnyxConversationRelayService.js's attachConversationRelayServer()
// sobre por qué 2 WebSocketServer con {server, path} en el mismo
// httpServer se pisan (abortHandshake 400 mutuo). index.js hace el
// dispatcher único de 'upgrade' por pathname.
function attachDialerRelayServer(httpServer) {
    const wss = new WebSocketServer({ noServer: true });

    wss.on('connection', (socket, req) => {
        const sessionId = `dialer_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        // 13 sep 2026 (audit externo #2, CRÍTICO confirmado): antes se leía
        // tenantId/campaignId/leadId/etc. crudos de la query string de la
        // conexión -- este WebSocket es alcanzable directo por cualquiera
        // sin pasar por el webhook firmado (`/answered`), así que esos
        // valores nunca fueron confiables. Ahora SOLO salen de un token
        // firmado por ese mismo webhook ya verificado con ed25519 real de
        // Telnyx (routes/telnyxDialerRelay.js). Sin token válido, la
        // conexión queda sin contexto (mismo comportamiento inerte de
        // siempre -- los frames 'prompt' ya se ignoraban sin dialerContext).
        let dialerContext = null;
        try {
            const url = new URL(req.url, 'http://localhost');
            const token = url.searchParams.get('token');
            if (token) {
                const decoded = verifyRelayToken(token);
                if (decoded && decoded.tenantId && decoded.scriptType) {
                    dialerContext = {
                        tenantId: decoded.tenantId,
                        scriptType: decoded.scriptType,
                        campaignId: decoded.campaignId || null,
                        leadId: decoded.leadId || null,
                        collectionsAccountId: decoded.collectionsAccountId || null,
                        record: decoded.record === true
                    };
                } else {
                    console.warn(`⚠️ [DialerRelay] (${sessionId}) token de conexión inválido o vencido -- se cierra el socket.`);
                    socket.close(1008, 'invalid or expired token');
                    return;
                }
            }
        } catch (e) {
            console.warn(`⚠️ [DialerRelay] (${sessionId}) no se pudo parsear la query string: ${e.message}`);
        }

        console.log(`📞 [DialerRelay] Nueva conexión WS (${sessionId}) -- tenant=${dialerContext?.tenantId ? dialerContext.tenantId.substring(0, 8) + '...' : 'desconocido'} scriptType=${dialerContext?.scriptType || '?'}`);

        let callMeta = null;
        let callLogId = null;
        let callStartedAt = null;
        let setupLookupPromise = null;
        const turnHistory = [];
        let systemPrompt = null;
        // 4 nov 2026 (pedido del dueño -- llamada de prueba real mostró que
        // si se le habla al bot mientras todavía está generando/hablando,
        // "se tilda"): contador de generación. Cada 'prompt' nuevo o
        // 'interrupt' lo incrementa; un respond() en vuelo chequea esto
        // antes de mandar audio o commitear al historial -- si ya no es la
        // generación activa, se descarta en silencio en vez de competir
        // por hablar con la respuesta nueva.
        let currentGeneration = 0;

        async function ensureSystemPrompt() {
            if (systemPrompt) return systemPrompt;
            // 1 nov 2026: el número único de transferencia
            // (business_settings.dialer_transfer_phone_number, confirmado
            // SIN configurar y sin uso real en ninguna llamada de esta
            // sesión) se reemplazó por el call center de agentes humanos
            // (dialerCallCenterService.js/dialer_human_agents) -- el
            // teléfono real a transferir ya viene resuelto en
            // `result.transferAgentPhone` (ver respond() más abajo), no
            // hace falta leer nada acá.
            systemPrompt = await loadTenantScript(dialerContext.tenantId, dialerContext.scriptType);
            return systemPrompt;
        }

        async function respond(voicePrompt, receivedAt, myGeneration) {
            const prompt = await ensureSystemPrompt();
            if (!prompt) {
                if (myGeneration !== currentGeneration) return;
                socket.send(JSON.stringify({ type: 'text', token: 'Disculpá, tengo un problema técnico en este momento.', last: true }));
                return;
            }

            let effectivePrompt = voicePrompt;
            if (detectVoiceAccessibilitySignal(voicePrompt)) {
                effectivePrompt = `${voicePrompt}\n\n${ACCESSIBILITY_INSTRUCTION}`;
            }

            // 4 nov 2026: streamear por chunks en vez de esperar el texto
            // completo -- es lo que más baja la latencia percibida (Telnyx
            // empieza a hablar la primera frase mientras el LLM todavía
            // genera el resto, en vez de esperar la respuesta entera).
            // onToken descarta en silencio si esta generación quedó vieja
            // (ver comentario del contador más arriba).
            let sentAnything = false;
            const result = await runDialerAgentLoop({
                systemPrompt: prompt,
                history: turnHistory,
                userMsg: effectivePrompt,
                tenantId: dialerContext.tenantId,
                scriptType: dialerContext.scriptType,
                callLogId,
                leadId: dialerContext.leadId,
                collectionsAccountId: dialerContext.collectionsAccountId,
                onToken: (chunk) => {
                    if (myGeneration !== currentGeneration) return;
                    sentAnything = true;
                    socket.send(JSON.stringify({ type: 'text', token: chunk, last: false }));
                }
            });

            if (myGeneration !== currentGeneration) {
                // Se invalidó mientras se generaba (llegó un 'interrupt' real
                // o un 'prompt' nuevo que la pisó) -- no commitear al
                // historial ni cerrar el frame. Esto es lo que evita el bug
                // real confirmado (dos respuestas superpuestas compitiendo
                // por hablar, reportado como "se tilda" en la llamada de
                // prueba del 4 nov 2026).
                console.log(`🚫 [DialerRelay] (${sessionId}) respuesta descartada -- ya no es la generación activa`);
                return;
            }

            turnHistory.push({ role: 'user', content: voicePrompt });
            turnHistory.push({ role: 'assistant', content: result.text });

            // Si ya se mandó por streaming, solo falta cerrar el turno
            // (token vacío, last:true). Si por algún motivo no se mandó
            // nada vía onToken (ej. el loop se agotó sin generar texto
            // final, cae al mensaje genérico de las 4 iteraciones), recién
            // ahí se manda el texto completo de una sola vez -- mismo
            // comportamiento de antes para ese caso borde.
            socket.send(JSON.stringify({ type: 'text', token: sentAnything ? '' : result.text, last: true }));
            console.log(`⏱️ [DialerRelay] (${sessionId}) latencia de respuesta: ${Date.now() - receivedAt}ms`);

            if (result.transferRequested && callMeta?.callControlId && result.transferAgentPhone) {
                console.log(`↪️ [DialerRelay] (${sessionId}) transferencia real a agente humano -- motivo: ${result.transferReason || 'sin especificar'} -- destino: ${result.transferAgentPhone}`);
                handleTransferRequest(callMeta.callControlId, result.transferAgentPhone).catch(() => {});
            }
        }

        socket.on('message', (raw) => {
            let frame;
            try {
                frame = JSON.parse(raw.toString());
            } catch (e) {
                console.warn(`⚠️ [DialerRelay] (${sessionId}) frame no-JSON:`, e.message);
                return;
            }

            switch (frame.type) {
                case 'setup': {
                    callMeta = { callControlId: frame.callControlId, from: frame.from, to: frame.to };
                    callStartedAt = Date.now();
                    setupLookupPromise = findCallLogRow(frame.callSid).then((row) => {
                        if (!row) return;
                        // Defensa en profundidad (13 sep 2026, audit externo #2,
                        // hallazgo #4): row.tenant_id es el dato REAL persistido
                        // cuando se originó esta llamada -- si no coincide con
                        // el tenant del token, algo no cierra (token de otra
                        // llamada, IDs cruzados) y no se sigue confiando en
                        // dialerContext para esta conexión.
                        const mismatch = (dialerContext?.tenantId && row.tenant_id !== dialerContext.tenantId)
                            || (dialerContext?.leadId && row.lead_id && row.lead_id !== dialerContext.leadId);
                        if (mismatch) {
                            console.warn(`⚠️ [DialerRelay] (${sessionId}) tenant/lead del token no coincide con dialer_call_log -- se descarta el contexto.`);
                            dialerContext = null;
                            return;
                        }
                        callLogId = row.id;
                        // Reemplaza el call_sid guardado al originar por el
                        // call_control_id real -- recién se conoce acá.
                        //
                        // 18 nov 2026 (A18, tanda 2): `.then(() => {})`
                        // descartaba {data, error} completo -- ni siquiera
                        // se destructuraba. El .catch(() => {}) de la línea
                        // de abajo tampoco lo cubre: el cliente de Supabase
                        // resuelve {error}, no rechaza la promesa.
                        db().from('dialer_call_log').update({
                            status: 'answered',
                            call_control_id: frame.callControlId || null,
                            updated_at: new Date().toISOString()
                        }).eq('id', row.id).then(({ error }) => {
                            if (error) {
                                console.error(`❌ [DialerRelay] (${sessionId}) no se pudo marcar 'answered' en dialer_call_log (id=${row.id}):`, {
                                    message: error.message, code: error.code, details: error.details, hint: error.hint
                                });
                            }
                        });
                    }).catch((e) => {
                        console.error(`❌ [DialerRelay] (${sessionId}) findCallLogRow/update de 'answered' falló de forma inesperada:`, e.message);
                    });
                    console.log(`📞 [DialerRelay] (${sessionId}) setup -- to=${frame.to} callSid=${frame.callSid} callControlId=${frame.callControlId}`);
                    if (dialerContext?.record && frame.callControlId) {
                        startRecording(frame.callControlId).then((result) => {
                            console.log(`🔴 [DialerRelay] (${sessionId}) grabación:`, result.started ? 'iniciada OK' : `FALLÓ (${result.reason})`);
                        });
                    }
                    break;
                }
                case 'prompt': {
                    if (!frame.last || !dialerContext) break;
                    const receivedAt = Date.now();
                    // Bump de generación ANTES de llamar a respond(): si
                    // todavía había una respuesta anterior en vuelo (el
                    // usuario volvió a hablar sin que llegara un frame
                    // 'interrupt' explícito), queda invalidada igual --
                    // defensa en profundidad además del manejo de
                    // 'interrupt' de abajo.
                    const myGeneration = ++currentGeneration;
                    respond(frame.voicePrompt, receivedAt, myGeneration).catch((err) => {
                        console.error(`❌ [DialerRelay] (${sessionId}) error generando respuesta:`, err.message);
                        if (myGeneration !== currentGeneration) return;
                        try {
                            socket.send(JSON.stringify({ type: 'text', token: 'Disculpá, ¿podés repetir eso?', last: true }));
                        } catch (_) { /* socket ya cerrado */ }
                    });
                    break;
                }
                case 'interrupt': {
                    // 4 nov 2026 (pedido del dueño, llamada de prueba real):
                    // antes esto solo se logueaba. Ahora invalida cualquier
                    // respond() en vuelo (deja de mandar audio/commitear al
                    // historial, ver respond() arriba) y trunca el último
                    // turno del asistente a lo que de verdad se llegó a
                    // escuchar -- si no, la IA cree en el próximo turno que
                    // dijo una frase completa que en realidad se cortó a la
                    // mitad.
                    console.log(`✋ [DialerRelay] (${sessionId}) interrumpido a los ${frame.durationUntilInterruptMs}ms -- dijo hasta ahí: "${frame.utteranceUntilInterrupt || ''}"`);
                    currentGeneration++;
                    if (typeof frame.utteranceUntilInterrupt === 'string' && frame.utteranceUntilInterrupt.trim()) {
                        const lastTurn = turnHistory[turnHistory.length - 1];
                        if (lastTurn && lastTurn.role === 'assistant') {
                            lastTurn.content = frame.utteranceUntilInterrupt;
                        }
                    }
                    break;
                }
                case 'dtmf':
                case 'error': {
                    console.log(`ℹ️ [DialerRelay] (${sessionId}) frame ${frame.type}`);
                    break;
                }
                default: {
                    console.log(`ℹ️ [DialerRelay] (${sessionId}) frame no manejado: ${frame.type}`);
                }
            }
        });

        socket.on('close', async () => {
            console.log(`📴 [DialerRelay] (${sessionId}) conexión cerrada`);
            // 1 nov 2026: antes esto se perdía cuando el WS cerraba ANTES de
            // que resolviera la promesa de findCallLogRow() lanzada en
            // 'setup' -- callLogId todavía era null en ese instante, y el
            // status se quedaba en 'answered' para siempre (confirmado con
            // 2 llamadas reales: Gabriel y Lorena, 1 nov 2026). Ahora se
            // espera esa misma promesa (ya en vuelo, no se relanza) antes de
            // decidir si hay o no un callLogId real.
            if (!callLogId && setupLookupPromise) {
                try { await setupLookupPromise; } catch (_) { /* ya logueado en el .catch original */ }
            }
            if (callLogId) {
                const durationSeconds = callStartedAt ? Math.round((Date.now() - callStartedAt) / 1000) : null;
                // 1 nov 2026: antes el transcript solo vivía en turnHistory
                // (memoria del proceso) y se perdía al cerrar -- sin esto,
                // dialerPromptRefinementService.js no tiene nada real que
                // analizar para mejorar el guion de ventas/cobranza.
                // 18 nov 2026 (A18, tanda 2): doble swallow -- `.then(()=>{})`
                // descartaba {data,error} sin destructurar, y el
                // `.catch(()=>{})` de atrás no lo cubre (Supabase resuelve
                // {error}, no rechaza). Si esto fallaba en silencio, la
                // fila se quedaba en 'answered' para siempre SIN
                // transcript -- dialerPromptRefinementService.js (que
                // depende de este transcript para mejorar el guion) nunca
                // tenía nada real que analizar, sin que nadie se enterara.
                db().from('dialer_call_log').update({
                    status: 'completed',
                    duration_seconds: durationSeconds,
                    transcript: turnHistory.length > 0 ? turnHistory : null,
                    updated_at: new Date().toISOString()
                }).eq('id', callLogId).then(({ error }) => {
                    if (error) {
                        console.error(`❌ [DialerRelay] (${sessionId}) no se pudo marcar 'completed' en dialer_call_log (id=${callLogId}) -- transcript y duración perdidos:`, {
                            message: error.message, code: error.code, details: error.details, hint: error.hint
                        });
                    }
                }).catch((e) => {
                    console.error(`❌ [DialerRelay] (${sessionId}) update 'completed' en dialer_call_log falló de forma inesperada:`, e.message);
                });
            } else {
                console.warn(`⚠️ [DialerRelay] (${sessionId}) cierre sin callLogId resuelto -- no se pudo marcar 'completed' ni guardar duración.`);
            }
        });

        socket.on('error', (err) => {
            console.error(`❌ [DialerRelay] (${sessionId}) error de socket:`, err.message);
        });
    });

    console.log(`📞 [DialerRelay] WebSocket server listo en ${DIALER_RELAY_WS_PATH}`);
    return wss;
}

module.exports = { attachDialerRelayServer, DIALER_RELAY_WS_PATH };

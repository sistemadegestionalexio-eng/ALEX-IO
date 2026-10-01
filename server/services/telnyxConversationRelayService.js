// telnyxConversationRelayService.js -- Fase 0 (spike de validación,
// 17 agosto 2026) + Fase 1 (MVP conversacional) + Fase 3 parcial
// (transcripción al CRM + selección de voz, 19 agosto 2026) del plan de
// voz en tiempo real (ver "ALEX IO Voz en Vivo", CLAUDE.md sección
// 108/109/111). Protocolo real confirmado contra la documentación de
// Telnyx (developers.telnyx.com/docs/voice/programmable-voice/
// conversation-relay), no inventado:
//
// Telnyx -> nosotros: frames { type: 'setup' | 'prompt' | 'dtmf' |
//   'interrupt' | 'error' }
// Nosotros -> Telnyx: frames { type: 'text' | 'play' | 'sendDigits' |
//   'language' | 'end' }
//
// Fase 1: si el número llamado ya está provisionado para un tenant real
// (tenantContext, resuelto en Fase 2 por routes/telnyxVoiceRelay.js), cada
// turno completo llama a generateResponse() real con el prompt/config real
// de ese tenant -- mismo patrón ya usado para Discord/Telegram/WebChat
// (loadInstanceConfig + botConfig + history). El número de prueba
// compartido de Fase 0 (sin tenant resuelto) sigue con el eco simple ya
// verificado, sin regresión.
//
// Fase 3 (parcial, ver honestidad en CLAUDE.md sección 111): al colgar,
// la transcripción real de la llamada se persiste en `messages` (mismo
// esquema que cualquier otro canal) y dispara `leadProcessor.processLeadAsync()`
// -- una llamada de voz genera un lead real en el CRM, igual que un chat.
// Todavía SIN manejo activo de interrupciones (barge-in) -- el frame
// `interrupt` solo se loguea, sin acción real -- eso requiere afinarse
// con una llamada telefónica real, no se puede verificar sin teléfono.
const { WebSocketServer } = require('ws');
const { loadInstanceConfig } = require('./instanceLoader');
const { generateResponse } = require('./alexBrain');
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('./supabaseClient');
const { processLeadAsync } = require('./leadProcessor');
const { verifyRelayToken } = require('./telnyxRelayToken');
const { runSupportAgentLoop } = require('./supportAgentService');

const db = () => supabaseAdmin || supabase;

// Modo "soporte técnico" (ver plan en elegant-pondering-babbage.md) --
// `mode` vive en whatsapp_sessions.value, igual que voice/language
// (routes/voiceAgentRoutes.js, POST /settings). A propósito NO viaja en el
// token firmado (evita bloat del payload y staleness si el tenant cambia
// el modo a mitad de una llamada en curso) -- se resuelve con una consulta
// fresca, cacheada por conexión, mismo criterio que `cachedBotConfig` ya
// usa para loadInstanceConfig().
async function resolveSessionMode(instanceId) {
    try {
        const { data } = await db()
            .from('whatsapp_sessions')
            .select('value')
            .eq('instance_id', instanceId)
            .maybeSingle();
        if (!data?.value) return 'generic';
        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        return parsed?.mode === 'tech_support' ? 'tech_support' : 'generic';
    } catch {
        return 'generic';
    }
}

// Guión de soporte técnico del tenant -- reusa el mismo campo que ya
// arma el prompt del cerebro genérico (customPrompt), con una instrucción
// fija que orienta el uso de las tools (mismo patrón que BASE_TUTOR_PERSONA
// en studentChat.js: reglas fijas + contexto específico del negocio).
const SUPPORT_AGENT_BASE_RULES = `Sos un agente de soporte técnico telefónico. Tu trabajo es ayudar al que llama a resolver su problema usando la base de conocimiento del negocio.

REGLAS FIJAS:
- Antes de responder cualquier pregunta técnica concreta, usá la tool search_knowledge_base para buscar la respuesta real -- nunca inventes un procedimiento que no esté en la base de conocimiento.
- Si la base de conocimiento no tiene la respuesta, decilo con honestidad y ofrecé transferir a un humano.
- Cuando la llamada llegue a una conclusión (resuelto o no), usá la tool log_resolution una sola vez, al final.
- Si la persona pide hablar con un humano, o el problema no se puede resolver con la información disponible, usá transfer_to_human.
- Mantené las respuestas breves y naturales para una llamada de voz, no leas una lista larga de pasos de una sola vez.`;

async function buildSupportSystemPrompt(instanceConfig) {
    const businessContext = instanceConfig.personality?.systemPrompt || instanceConfig.customPrompt || '';
    const botName = instanceConfig.personality?.botName || instanceConfig.companyName || 'Asistente';
    return `${SUPPORT_AGENT_BASE_RULES}\n\nSos ${botName}, el agente de soporte de este negocio.${businessContext ? `\n\nContexto del negocio:\n${businessContext}` : ''}`;
}

async function createSupportCallLog(tenantId, instanceId, phone) {
    try {
        const { data, error } = await db()
            .from('support_call_log')
            .insert({ tenant_id: tenantId, instance_id: instanceId, phone: phone || null, status: 'in_progress' })
            .select('id')
            .single();
        if (error) {
            console.warn('[ConversationRelay] No se pudo crear support_call_log:', error.message);
            return null;
        }
        return data?.id || null;
    } catch (err) {
        console.warn('[ConversationRelay] Error creando support_call_log:', err.message);
        return null;
    }
}

// Fase 3: guarda la transcripción real de la llamada en `messages` (mismo
// esquema que WhatsApp/Telegram/Discord/etc -- direction INBOUND/OUTBOUND,
// prefijo `[voz]` para distinguir el canal en el Live Chat) y dispara la
// extracción de lead real, igual que cualquier otro canal. Fire-and-forget
// -- no debe retrasar ni romper el cierre de la llamada si la base falla.
async function persistCallTranscript(tenantContext, callMeta, turnHistory, sessionId) {
    if (!tenantContext || !turnHistory.length || !isSupabaseEnabled) return;

    const { tenantId, instanceId } = tenantContext;
    const remoteJid = callMeta?.from || `voice_unknown_${sessionId}`;

    try {
        const rows = turnHistory.map((turn) => ({
            instance_id: instanceId,
            tenant_id: tenantId,
            remote_jid: remoteJid,
            direction: turn.role === 'user' ? 'INBOUND' : 'OUTBOUND',
            message_type: 'text',
            content: `[voz] ${turn.content}`
        }));
        const { error } = await db().from('messages').insert(rows);
        if (error) {
            console.warn(`⚠️ [ConversationRelay] (${sessionId}) no se pudo guardar la transcripción:`, error.message);
        }
    } catch (err) {
        console.warn(`⚠️ [ConversationRelay] (${sessionId}) error guardando transcripción:`, err.message);
    }

    try {
        await processLeadAsync(tenantId, instanceId, remoteJid, turnHistory, 'telnyx_voice');
    } catch (err) {
        console.warn(`⚠️ [ConversationRelay] (${sessionId}) error procesando lead de la llamada:`, err.message);
    }
}

const CONVERSATION_RELAY_WS_PATH = '/api/telnyx/voice-relay/stream';

// 10 sep 2026: `{ server: httpServer, path }` funcionaba bien mientras
// este era el ÚNICO WebSocketServer custom del proceso -- al sumar un
// segundo (dialerConversationRelayService.js, mismo httpServer, path
// distinto) se rompió: `ws` registra un listener de 'upgrade' por cada
// instancia, y cada uno llama a `abortHandshake(socket, 400)` en
// cualquier request cuyo path NO sea el suyo -- si el que corre primero
// (orden de registro) no matchea, aborta la conexión con un 400 real
// ANTES de que el segundo listener (cuyo path sí matcheaba) llegue a
// correr. Confirmado en vivo: una conexión real a
// /api/telnyx/dialer/stream devolvía 400 porque este servidor (registrado
// primero) la rechazaba por no ser su propio path. Fix: `noServer: true`
// acá y en el dialer -- index.js hace UN solo dispatcher de 'upgrade'
// que enruta por pathname a la instancia correcta, sin que ninguna
// aborte el path de la otra. Cero cambio en la lógica de frames de acá
// abajo, solo en cómo se conecta al httpServer.
function attachConversationRelayServer(httpServer) {
    const wss = new WebSocketServer({ noServer: true });

    wss.on('connection', (socket, req) => {
        const sessionId = `crelay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        // Fase 2 (CLAUDE.md sección 108): si el número llamado ya está
        // provisionado para un tenant real, routes/telnyxVoiceRelay.js
        // (`/incoming`) le agrega un token FIRMADO (13 sep 2026, audit
        // externo #2 -- antes eran tenantId/instanceId crudos en la query
        // string, que cualquiera podía conectar con los valores que
        // quisiera, ya que este WebSocket es alcanzable directo sin pasar
        // por ningún webhook verificado) a la URL wss:// -- se verifica
        // acá, y SOLO de ahí sale tenantContext. Un token ausente deja
        // tenantContext en null a propósito (modo genérico de Fase 0,
        // número de prueba compartido, sin cambios de comportamiento). Un
        // token presente pero inválido/vencido corta la conexión -- eso sí
        // es una señal real de manipulación, no un caso normal a tolerar.
        let tenantContext = null;
        try {
            const url = new URL(req.url, 'http://localhost');
            const token = url.searchParams.get('token');
            if (token) {
                const decoded = verifyRelayToken(token);
                if (decoded && decoded.tenantId && decoded.instanceId) {
                    tenantContext = { tenantId: decoded.tenantId, instanceId: decoded.instanceId };
                } else {
                    console.warn(`⚠️ [ConversationRelay] (${sessionId}) token de conexión inválido o vencido -- se cierra el socket.`);
                    socket.close(1008, 'invalid or expired token');
                    return;
                }
            }
        } catch (e) {
            console.warn(`⚠️ [ConversationRelay] (${sessionId}) no se pudo parsear la query string de la conexión: ${e.message}`);
        }

        console.log(`📞 [ConversationRelay] Nueva conexión WS (${sessionId}) -- tenant=${tenantContext?.tenantId ? tenantContext.tenantId.substring(0, 8) + '...' : 'genérico (Fase 0)'}`);
        let callMeta = null;

        // Fase 1: memoria en RAM de la llamada en curso -- se pierde al
        // colgar (persistirla en `messages`/`leads` es la Fase 3, todavía
        // no construida). `cachedBotConfig` evita pegarle a la base en
        // cada turno de la misma llamada, solo en el primero.
        const turnHistory = [];
        let cachedBotConfig = null;

        // Modo "soporte técnico" (ver plan en elegant-pondering-babbage.md)
        // -- resuelto una sola vez por conexión en 'setup', junto con la
        // fila real de support_call_log si aplica.
        let sessionMode = 'generic';
        let supportSystemPrompt = null;
        let supportCallLogId = null;
        // Resuelto en 'setup' -- el 'prompt' real lo espera antes de
        // branchear, para no arrancar un turno con el modo todavía sin
        // confirmar (ventana angosta pero real entre 'setup' y el primer
        // 'prompt' con contenido).
        let modeResolutionPromise = Promise.resolve();

        async function respondWithSupportAgent(voicePrompt, receivedAt) {
            if (!supportSystemPrompt) {
                const instanceConfig = await loadInstanceConfig(tenantContext.instanceId) || {};
                supportSystemPrompt = await buildSupportSystemPrompt(instanceConfig);
            }

            const result = await runSupportAgentLoop({
                systemPrompt: supportSystemPrompt,
                history: turnHistory,
                userMsg: voicePrompt,
                tenantId: tenantContext.tenantId,
                instanceId: tenantContext.instanceId,
                callLogId: supportCallLogId
            });
            const reply = result.text || 'No tengo una respuesta en este momento, ¿podés repetir eso?';

            turnHistory.push({ role: 'user', content: voicePrompt });
            turnHistory.push({ role: 'assistant', content: reply });

            socket.send(JSON.stringify({ type: 'text', token: reply, last: true }));
            console.log(`⏱️ [ConversationRelay] (${sessionId}) latencia de respuesta (soporte técnico): ${Date.now() - receivedAt}ms`);

            if (result.transferRequested) {
                console.log(`↪️ [ConversationRelay] (${sessionId}) transferencia a humano solicitada -- motivo: ${result.transferReason || 'sin especificar'}`);
            }
        }

        async function respondWithRealBrain(voicePrompt, receivedAt) {
            if (!cachedBotConfig) {
                const instanceConfig = await loadInstanceConfig(tenantContext.instanceId) || {};
                cachedBotConfig = {
                    bot_name: instanceConfig.personality?.botName || instanceConfig.companyName || 'Asistente',
                    customPrompt: instanceConfig.personality?.systemPrompt || instanceConfig.customPrompt || '',
                    personality: instanceConfig.personality || { botName: 'Asistente' },
                    tenantId: tenantContext.tenantId,
                    instanceId: tenantContext.instanceId,
                    customerId: callMeta?.from || `voice_${sessionId}`
                };
            }

            const result = await generateResponse({
                message: voicePrompt,
                history: turnHistory,
                botConfig: cachedBotConfig,
                isAudio: false
            });
            const reply = result?.text || 'No tengo una respuesta en este momento, ¿podés repetir eso?';

            turnHistory.push({ role: 'user', content: voicePrompt });
            turnHistory.push({ role: 'assistant', content: reply });

            socket.send(JSON.stringify({ type: 'text', token: reply, last: true }));
            console.log(`⏱️ [ConversationRelay] (${sessionId}) latencia de respuesta real (generateResponse): ${Date.now() - receivedAt}ms`);
        }

        socket.on('message', (raw) => {
            let frame;
            try {
                frame = JSON.parse(raw.toString());
            } catch (e) {
                console.warn(`⚠️ [ConversationRelay] (${sessionId}) frame no-JSON recibido:`, e.message);
                return;
            }

            switch (frame.type) {
                case 'setup': {
                    callMeta = {
                        callSid: frame.callSid,
                        callControlId: frame.callControlId,
                        from: frame.from,
                        to: frame.to,
                        customParameters: frame.customParameters || {},
                        tenantContext
                    };
                    console.log(`📞 [ConversationRelay] (${sessionId}) setup — from=${frame.from} to=${frame.to} callSid=${frame.callSid} tenant=${tenantContext?.tenantId ? tenantContext.tenantId.substring(0, 8) + '...' : 'genérico'}`);

                    if (tenantContext) {
                        modeResolutionPromise = resolveSessionMode(tenantContext.instanceId).then(async (mode) => {
                            sessionMode = mode;
                            if (mode === 'tech_support') {
                                supportCallLogId = await createSupportCallLog(tenantContext.tenantId, tenantContext.instanceId, frame.from);
                                console.log(`🛠️ [ConversationRelay] (${sessionId}) modo soporte técnico -- callLogId=${supportCallLogId || 'sin guardar'}`);
                            }
                        }).catch((err) => {
                            console.warn(`⚠️ [ConversationRelay] (${sessionId}) no se pudo resolver el modo de la sesión:`, err.message);
                        });
                    }
                    break;
                }

                case 'prompt': {
                    // 'last' marca el final del turno del que llama -- los frames
                    // sin 'last' son transcripción parcial en vivo, todavía
                    // cambiando, no conviene responder a esos.
                    if (!frame.last) break;
                    const receivedAt = Date.now();
                    console.log(`🗣️ [ConversationRelay] (${sessionId}) dijo: "${frame.voicePrompt}"`);

                    if (!tenantContext) {
                        // Modo genérico de Fase 0 -- número de prueba
                        // compartido, sin tenant real detrás. Se mantiene el
                        // eco ya verificado contra producción real, sin
                        // regresión.
                        const reply = `Escuché que dijiste: ${frame.voicePrompt}. Este es un eco de prueba de ALEX IO -- todavía sin el cerebro conectado.`;
                        socket.send(JSON.stringify({ type: 'text', token: reply, last: true }));
                        console.log(`⏱️ [ConversationRelay] (${sessionId}) latencia de respuesta (eco): ${Date.now() - receivedAt}ms`);
                        break;
                    }

                    (async () => {
                        await modeResolutionPromise;
                        if (sessionMode === 'tech_support') {
                            await respondWithSupportAgent(frame.voicePrompt, receivedAt);
                        } else {
                            await respondWithRealBrain(frame.voicePrompt, receivedAt);
                        }
                    })().catch((err) => {
                        console.error(`❌ [ConversationRelay] (${sessionId}) error generando respuesta real:`, err.message);
                        try {
                            socket.send(JSON.stringify({ type: 'text', token: 'Disculpá, tuve un problema técnico. ¿Podés repetir eso?', last: true }));
                        } catch (sendErr) {
                            console.error(`❌ [ConversationRelay] (${sessionId}) no se pudo mandar el fallback de error:`, sendErr.message);
                        }
                    });
                    break;
                }

                case 'interrupt': {
                    console.log(`✋ [ConversationRelay] (${sessionId}) interrumpido a los ${frame.durationUntilInterruptMs}ms -- dijo hasta ahí: "${frame.utteranceUntilInterrupt}"`);
                    break;
                }

                case 'dtmf': {
                    console.log(`🔢 [ConversationRelay] (${sessionId}) DTMF: ${frame.digit}`);
                    break;
                }

                case 'error': {
                    console.error(`❌ [ConversationRelay] (${sessionId}) error reportado por Telnyx: ${frame.description}`);
                    break;
                }

                default: {
                    console.log(`ℹ️ [ConversationRelay] (${sessionId}) frame no manejado en esta fase: ${frame.type}`);
                }
            }
        });

        socket.on('close', () => {
            console.log(`📴 [ConversationRelay] (${sessionId}) conexión cerrada -- callSid=${callMeta?.callSid || 'desconocido'}`);
            if (supportCallLogId) {
                // Si log_resolution ya corrió, esto no pisa resolved/outcome
                // (solo toca status) -- si nunca corrió (ej. colgó sin que la
                // IA llegara a cerrar el loop), igual queda marcada completed
                // en vez de in_progress para siempre.
                db().from('support_call_log').update({ status: 'completed', updated_at: new Date().toISOString() }).eq('id', supportCallLogId).then(() => {}).catch(() => {});
            }
            persistCallTranscript(tenantContext, callMeta, turnHistory, sessionId).catch((err) => {
                console.error(`❌ [ConversationRelay] (${sessionId}) fallo inesperado persistiendo la llamada:`, err.message);
            });
        });

        socket.on('error', (err) => {
            console.error(`❌ [ConversationRelay] (${sessionId}) error de socket:`, err.message);
        });
    });

    console.log(`📞 [ConversationRelay] WebSocket server listo en ${CONVERSATION_RELAY_WS_PATH}`);
    return wss;
}

module.exports = { attachConversationRelayServer, CONVERSATION_RELAY_WS_PATH };

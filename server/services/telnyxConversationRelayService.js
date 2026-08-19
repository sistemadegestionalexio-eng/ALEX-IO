// telnyxConversationRelayService.js -- Fase 0 (spike de validación) del
// plan de voz en tiempo real, 17 agosto 2026 (ver "ALEX IO Voz en Vivo",
// informe técnico de esta misma sesión). Protocolo real confirmado contra
// la documentación de Telnyx (developers.telnyx.com/docs/voice/
// programmable-voice/conversation-relay), no inventado:
//
// Telnyx -> nosotros: frames { type: 'setup' | 'prompt' | 'dtmf' |
//   'interrupt' | 'error' }
// Nosotros -> Telnyx: frames { type: 'text' | 'play' | 'sendDigits' |
//   'language' | 'end' }
//
// Alcance de ESTA fase, a propósito: eco simple (repite lo que dijo el
// que llama) + logging de latencia real. Todavía NO llama a
// generateResponse() -- el objetivo es confirmar el protocolo real y
// medir la latencia real de Telnyx antes de invertir en la integración
// con el cerebro conversacional (Fase 1, pendiente).
const { WebSocketServer } = require('ws');

const CONVERSATION_RELAY_WS_PATH = '/api/telnyx/voice-relay/stream';

function attachConversationRelayServer(httpServer) {
    const wss = new WebSocketServer({ server: httpServer, path: CONVERSATION_RELAY_WS_PATH });

    wss.on('connection', (socket, req) => {
        const sessionId = `crelay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        // Fase 2 (CLAUDE.md sección 108): si el número llamado ya está
        // provisionado para un tenant real, routes/telnyxVoiceRelay.js
        // (`/incoming`) le agrega tenantId/instanceId como query params a
        // la URL wss:// -- se leen acá para identificar de quién es la
        // llamada. Ausentes = modo genérico de Fase 0 (número de prueba
        // compartido, sin tenant real detrás todavía).
        let tenantContext = null;
        try {
            const url = new URL(req.url, 'http://localhost');
            const tenantId = url.searchParams.get('tenantId');
            const instanceId = url.searchParams.get('instanceId');
            if (tenantId && instanceId) tenantContext = { tenantId, instanceId };
        } catch (e) {
            console.warn(`⚠️ [ConversationRelay] (${sessionId}) no se pudo parsear la query string de la conexión: ${e.message}`);
        }

        console.log(`📞 [ConversationRelay] Nueva conexión WS (${sessionId}) -- tenant=${tenantContext?.tenantId ? tenantContext.tenantId.substring(0, 8) + '...' : 'genérico (Fase 0)'}`);
        let callMeta = null;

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
                    break;
                }

                case 'prompt': {
                    // 'last' marca el final del turno del que llama -- los frames
                    // sin 'last' son transcripción parcial en vivo, todavía
                    // cambiando, no conviene responder a esos.
                    if (!frame.last) break;
                    const receivedAt = Date.now();
                    console.log(`🗣️ [ConversationRelay] (${sessionId}) dijo: "${frame.voicePrompt}"`);
                    const reply = `Escuché que dijiste: ${frame.voicePrompt}. Este es un eco de prueba de ALEX IO -- todavía sin el cerebro conectado.`;
                    socket.send(JSON.stringify({ type: 'text', token: reply, last: true }));
                    console.log(`⏱️ [ConversationRelay] (${sessionId}) latencia de respuesta: ${Date.now() - receivedAt}ms`);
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
        });

        socket.on('error', (err) => {
            console.error(`❌ [ConversationRelay] (${sessionId}) error de socket:`, err.message);
        });
    });

    console.log(`📞 [ConversationRelay] WebSocket server listo en ${CONVERSATION_RELAY_WS_PATH}`);
    return wss;
}

module.exports = { attachConversationRelayServer, CONVERSATION_RELAY_WS_PATH };

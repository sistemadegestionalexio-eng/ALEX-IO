const useSupabaseAuthState = require('./useSupabaseAuthState');
const QRCode = require('qrcode');
const fs = require('fs');
const pino = require('pino');

// Polyfill for global crypto (Required for Baileys on some Node envs like older Node 18/20)
if (!global.crypto) {
    global.crypto = require('crypto');
}
const express = require('express');
const router = express.Router();
const alexBrain = require('./alexBrain');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('./supabaseClient');
const copperService = require('./copperService');
const { encrypt, decrypt } = require('../utils/encryptionHelper');
const { isChannelAllowedForPlan, hasPremiumChannelFields } = require('../utils/planChannelGate');
const { getBotLimit, countTenantBots } = require('../utils/planBotLimit');
const { trackEvent } = require('./observability');
const { redis, isRedisEnabled, acquireLock, releaseLock } = require('./redisService');

// Shared cross-module runtime state (Maps + socket accessor) — extracted to
// whatsappRuntimeState.js (refactor: task #35, no behavior change).
const {
    activeSessions,
    clientConfigs,
    sessionStatus,
    reconnectAttempts,
    conversationMemory,
    whatsappSockets,
    connectionStates,
    botEventLogs,
    botAiUsage,
    setSocket,
    getSocket,
} = require('./whatsapp/whatsappRuntimeState');

// Session Management
const conversationStateService = require('./conversationStateService');
// Hydrate the conversation states cache on startup
conversationStateService.hydrateCache().catch(err => console.error('Failed to hydrate conversation states:', err));
const operationalState = require('./operationalState');
const sessionsDir = './sessions';
const sessionsTable = process.env.WHATSAPP_SESSIONS_TABLE || 'whatsapp_sessions';
const usageTable = 'tenant_usage_metrics';
const maxReconnectAttempts = Number(process.env.WHATSAPP_MAX_RECONNECT_ATTEMPTS || 5);
const {
    SALES_INTENT_TERMS,
    SUPPORT_INTENT_TERMS,
    normalizeIntentText,
    hasIntentTerm,
    classifyInboundIntent
} = require('./intentClassifier');

// Bot event log / AI usage telemetry — extracted to whatsapp/botTelemetry.js
// (refactor: task #35, no behavior change).
const {
    logBotEvent,
    trackAiUsage,
} = require('./whatsapp/botTelemetry');

if (!fs.existsSync(sessionsDir)) fs.mkdirSync(sessionsDir, { recursive: true });

// Session lifecycle (status transitions, hydration, teardown, resolution)
// — extracted to whatsapp/sessionLifecycle.js (refactor: task #35, no
// behavior change). The hydrateSessionStatus() boot call now runs inside
// that module at require-time, same relative position as before.
const {
    updateSessionStatus,
    hydrateSessionStatus,
    clearSessionRuntime,
    stopAndCleanupInstance,
    safeDeletePersistentSession,
    purgeBotData,
    resolveSessionInfo,
} = require('./whatsapp/sessionLifecycle');

// Instance-ownership guard — extracted to whatsapp/ownershipGuard.js
// (refactor: task #35, no behavior change).
const { isOwnerTenant, forbidIfNotOwner } = require('./whatsapp/ownershipGuard');

// Bot participando en grupos de WhatsApp (1 sep 2026, CLAUDE.md sección
// 125) -- responde por @mención, comparte contenido propio, avisa ante
// palabras prohibidas. Corre por un SEGUNDO listener de 'messages.upsert'
// (ver connectToWhatsApp más abajo), completamente separado de
// handleQRMessage() -- no cambia nada del flujo de conversación 1:1.
const { handleGroupMessage } = require('./whatsapp/whatsappGroupService');
const { isHistoricalMessageSync } = require('./whatsapp/messageSyncGuard');
const { classifyDisconnect } = require('./whatsapp/disconnectClassifier');

// --- HANDLER: QR MODE (Baileys) ---
async function handleQRMessage(sock, msg, instanceId) {
    const { downloadMediaMessage } = require('@whiskeysockets/baileys');
    const waProcessingStart = Date.now();
    if (!msg.message || msg.key.fromMe) return;

    const remoteJid = msg.key.remoteJid;
    if (!remoteJid || remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) return;

    // Ignorar mensajes de grupos para evitar loops y consumo excesivo (Configurable)
    const ignoreGroups = process.env.WHATSAPP_IGNORE_GROUPS !== 'false'; // Por defecto true, permite 'false' para activar
    if (ignoreGroups && remoteJid.endsWith('@g.us')) {
        return;
    }

    // Filtro estricto: ignorar mensajes de protocolo, sincronización de historial, etc.
    if (msg.message.protocolMessage || msg.message.historySyncNotification || msg.message.appStateSyncKeyShare) {
        return; // Silenciosamente ignorar ruido del sistema
    }

    let text = msg.message.conversation || msg.message.extendedTextMessage?.text || msg.message.imageMessage?.caption;
    const hasImage = !!(msg.message.imageMessage || msg.message.image);
    const audioMessage = msg.message.audioMessage;
    let isAudioMessage = !!audioMessage;

    // Solo loguear si parece ser un mensaje real destinado al bot
    console.log(`📩 [${instanceId}] Mensaje entrante de ${remoteJid}:`, JSON.stringify(msg.message).substring(0, 80));

    if (audioMessage) {
        try {
            console.log(`🎙️ [${instanceId}] Descargando nota de voz de ${remoteJid}...`);
            const buffer = await downloadMediaMessage(
                msg,
                'buffer',
                {},
                { logger: pino({ level: 'silent' }) }
            );

            console.log(`🎙️ [${instanceId}] Transcribiendo nota de voz (Whisper)...`);
            const transcription = await alexBrain.transcribeAudio(buffer);
            text = transcription.text || transcription; // Fallback string handling
            console.log(`📝 [${instanceId}] Transcripción Whisper: "${text}"`);
        } catch (err) {
            console.error(`❌ [${instanceId}] STT Error:`, err.message);
            await sock.sendMessage(remoteJid, { text: 'Lo siento, no pude escuchar bien tu nota de voz. ¿Podrías escribirlo? 😅' });
            return;
        }
    }

    if (hasImage && !text) {
        await sock.sendMessage(remoteJid, { text: '¡Hola! Soy Alex. Lamentablemente, en este momento no puedo ver imágenes. ¿Podrías describirme con palabras lo que necesitas? Así podré ayudarte mejor 😊' });
        return;
    }

    if (!text) return; // Ignore stickers, docs for now if no text

    const config = clientConfigs.get(instanceId) || { companyName: 'ALEX IO' };

    // 17 julio 2026: clientConfigs (el mapa en memoria que usa Baileys) no
    // siempre tiene el prompt personalizado -- se puebla parcialmente desde
    // /connect (solo lo que mandó ESE POST puntual) y desde
    // hydrateSessionStatus() al reiniciar el servidor (que ni siquiera
    // incluye customPrompt, ver esa función más arriba en este archivo).
    // Reconectar el bot (rescan QR tras un fatal_error_44x) o un simple
    // restart/redeploy del backend podía dejar el bot respondiendo con el
    // prompt de demo global de ALEX IO ("Soy ALEX, el asistente de ALEX
    // IO...") en vez del real -- confirmado en vivo con un bot real (DR
    // MIGUEL ANGEL LOPEZ) que tenía su prompt guardado correctamente en
    // whatsapp_sessions/bot_configs/bots (830 caracteres, idéntico en las
    // 3), pero clientConfigs en memoria no lo traía. instanceLoader.js SÍ
    // tiene la lógica completa de fallback (bot_configs > bots >
    // whatsapp_sessions) pero nunca se llamaba desde acá (solo desde
    // messageRouter.js/otros canales, nunca desde el flujo real de
    // Baileys) -- se usa acá como refresco puntual, no como reemplazo de
    // clientConfigs, para no tocar nada más de la sesión en memoria (voz,
    // credenciales ya cargadas, etc.).
    if (!config.customPrompt && isSupabaseEnabled) {
        try {
            const { loadInstanceConfig } = require('./instanceLoader');
            const freshConfig = await loadInstanceConfig(instanceId, config.tenantId);
            if (freshConfig?.customPrompt) {
                config.customPrompt = freshConfig.customPrompt;
                config.prompt = freshConfig.customPrompt;
                config.personality = {
                    ...(config.personality || {}),
                    systemPrompt: freshConfig.customPrompt,
                    constitution: config.personality?.constitution ?? freshConfig.personality?.constitution
                };
                if (config.hotLeadCriteria == null) config.hotLeadCriteria = freshConfig.hotLeadCriteria;
                clientConfigs.set(instanceId, config);
                console.log(`🔄 [${instanceId}] Prompt personalizado refrescado desde la base (clientConfigs no lo tenía).`);
            }
        } catch (e) {
            console.warn(`⚠️ [${instanceId}] No se pudo refrescar el prompt personalizado:`, e.message);
        }
    }

    const tenantId = config.tenantId;

    // --- Asistente interno del dueño (10 sep 2026) ---
    // Si el número que escribe coincide con business_settings.owner_admin_phone
    // (cargado por el propio tenant, ver FollowUpPanel.jsx), el mensaje se
    // desvía al asistente interno (ownerAssistantService.js) y NUNCA toca el
    // flujo normal de cliente -- no se loguea en `messages` (evita que quede
    // como un "lead" real), no pasa por checkMessageLimit ni por el prompt de
    // ventas del negocio. Restringido a Baileys, no toca messageRouter.js.
    if (tenantId && isSupabaseEnabled) {
        try {
            const { isOwnerAdminMessage, handleOwnerAdminMessage } = require('./whatsapp/ownerAssistantService');
            if (await isOwnerAdminMessage(tenantId, remoteJid, sock)) {
                await handleOwnerAdminMessage(sock, remoteJid, text, instanceId, tenantId, config, msg.key.id);
                return;
            }
        } catch (e) {
            console.warn(`⚠️ [${instanceId}] Error chequeando asistente del dueño:`, e.message);
        }
    }

    // --- Omni-Language Inbox Translation ---
    const translationResult = await alexBrain.translateIncomingMessage(text, 'es');
    const processedText = translationResult.translated || translationResult.original;

    if (tenantId && isSupabaseEnabled) {
        // NOTE: `messages` has no `intent` column in production (confirmed live
        // against Supabase) — this insert used to send one anyway, which made
        // PostgREST reject EVERY inbound row with "column messages.intent does
        // not exist". Silent because it's fire-and-forget: the customer's
        // message was simply never saved, so the live chat never showed it,
        // the AI lost all prior customer turns on every subsequent reply (hence
        // the repeated opening pitch), and nothing downstream had real
        // conversation history to detect buying intent or accessibility needs
        // from. Intent is already computed on read elsewhere (see the
        // analytics endpoint below, off `msg.content`), so it doesn't need to
        // be stored here too.
        supabase.from('messages').insert({
            instance_id: instanceId,
            tenant_id: tenantId,
            remote_jid: remoteJid,
            direction: 'INBOUND',
            message_type: 'text',
            content: processedText,
            content_original: translationResult.original,
            translation_model: translationResult.model || 'none'
        }).select('id').single().then(({ data, error }) => {
            if (error) {
                console.warn(`⚠️ [${instanceId}] Error logging inbound message:`, error.message);
                return;
            }
            // "ALEX IO aprende de las respuestas de los clientes" -- empareja
            // este mensaje del cliente con la última respuesta del bot y
            // clasifica el resultado (fire-and-forget, no bloquea la
            // respuesta real al cliente).
            require('./responseFeedbackService').analyzeAndSaveOutcome({
                tenantId, instanceId, remoteJid,
                customerText: processedText,
                customerMessageId: data?.id
            }).catch(() => {});
        });
    }

    try {
        await sock.readMessages([msg.key]);
        await sock.sendPresenceUpdate('composing', remoteJid);

        // Phase 3: Check Limits via billing middleware (uses users table + atomic RPC)
        const limitLang = config.targetLanguage || 'es';
        const limitCheck = await checkMessageLimit(tenantId, 'whatsapp', limitLang);
        if (!limitCheck.allowed) {
            await sock.sendMessage(remoteJid, { text: limitCheck.message });
            console.log(`❌ [${config.companyName}] Límite superado: ${limitCheck.used}/${limitCheck.limit} mensajes`);
            return;
        }

        let history = [];
        const memKey = `${instanceId}_${remoteJid}`;

        if (tenantId && isSupabaseEnabled) {
            try {
                const { data: dbHistory } = await supabase
                    .from('messages')
                    .select('direction, content, content_original')
                    .eq('instance_id', instanceId)
                    .eq('remote_jid', remoteJid)
                    .order('created_at', { ascending: false })
                    .limit(80);

                if (dbHistory && dbHistory.length > 0) {
                    history = dbHistory.reverse().map(row => ({
                        role: row.direction === 'INBOUND' ? 'user' : 'assistant',
                        content: row.content_original || row.content
                    }));
                }
            } catch (err) {
                console.warn(`⚠️ [${instanceId}] Error fetching history from Supabase:`, err.message);
                history = conversationMemory.get(memKey) || [];
            }
        } else {
            history = conversationMemory.get(memKey) || [];
        }

        // Add original text to history for AI context
        history.push({ role: 'user', content: text });
        // Although we limit to 10 DB, memory fallback can keep up to 20
        if (history.length > 100) history = history.slice(-100);

        // --- Check if Human manually paused this lead ---
        if (conversationStateService.isBotPaused(instanceId, remoteJid)) {
            console.log(`⏸️ [${config.companyName}] Bot en pausa manual para ${remoteJid}. Ignorando IA.`);
            return; // Exit early, message is already saved in DB for reading.
        }

        // --- Conversational Booking Flow (turnos/citas) — SOLO continuidad ---
        // Desde el 13 julio 2026 el agendamiento nuevo lo maneja
        // alexBrain.generateResponse() con function calling real, siguiendo
        // el prompt del tenant (ver runBookingAgentLoop en alexBrain.js).
        // Esta máquina de menús numéricos vieja ya NO se dispara por
        // palabra clave -- solo sigue atendiendo a alguien que ya estaba
        // a mitad de un flujo viejo (bookingSession existente) para no
        // dejarlo colgado; cualquier intento nuevo de agendar cae en la IA.
        try {
            const bookingService = require('./conversationalBookingService');
            const bookingSession = await bookingService.getBookingSession(tenantId, instanceId, remoteJid);

            if (bookingSession) {
                const bookingReply = await bookingService.handleBookingMessage(
                    tenantId, instanceId, remoteJid, processedText, processedText, bookingSession
                );
                await sock.sendMessage(remoteJid, { text: bookingReply });

                if (tenantId && isSupabaseEnabled) {
                    supabase.from('messages').insert({
                        instance_id: instanceId,
                        tenant_id: tenantId,
                        remote_jid: remoteJid,
                        direction: 'OUTBOUND',
                        message_type: 'text',
                        content: bookingReply
                    }).then(({ error }) => {
                        if (error) console.warn(`⚠️ [${instanceId}] Error logging booking reply:`, error.message);
                    });
                }
                return;
            }
        } catch (bookingErr) {
            console.error(`⚠️ [${instanceId}] Error en flujo de booking:`, bookingErr.message);
            // No relanzar -- si el booking service falla, seguimos a la IA
            // normal en vez de dejar al cliente sin respuesta.
        }

        // --- ALEX Inclusive: Accessibility Detection ---
        const inclusiveService = require('./inclusiveProfileService');

        // Declaración explícita del usuario (ej. "soy sordo") tiene prioridad
        // sobre la inferencia automática por patrones de escritura, y corta
        // el turno acá mismo — no hace falta llamar a la IA para confirmar esto.
        const { detectExplicitAccessibilityIntent, CONFIRMATION_MESSAGES } = require('./accessibilityIntent');
        const explicitProfileType = detectExplicitAccessibilityIntent(text);
        if (explicitProfileType) {
            try {
                await inclusiveService.setManualProfile(remoteJid, config.tenantId, explicitProfileType);
            } catch (err) {
                console.warn('⚠️ [Inclusive] No se pudo fijar el perfil manual:', err.message);
            }
            await sock.sendMessage(remoteJid, { text: CONFIRMATION_MESSAGES[explicitProfileType] });
            return;
        }

        const accessProfile = await inclusiveService.analyzeAndUpdateProfile({
            userIdentifier: remoteJid,
            tenantId:       config.tenantId,
            message:        text,
            responseTimeSec: 0,
            previousMessages: history.slice(-5).map(h => h.content || h.text || '')
        }).catch((err) => {
            console.warn('⚠️ [Inclusive] Detection failed, fallback to standard:', err.message);
            return { profile_type: 'standard' };
        });

        // 22 agosto 2026 (informe técnico RAG/auto-aprendizaje): a diferencia
        // de messageRouter.js (WebChat/Messenger/Instagram/Meta Cloud/TikTok,
        // que ya envuelve esta misma llamada en un Promise.race de 20s con
        // fallback), Baileys -- el canal de MAYOR volumen -- llamaba a
        // generateResponse() sin ningún timeout ni fallback: si colgaba
        // (ej. una llamada de embedding del RAG sin timeout propio) o tiraba
        // una excepción real, el catch general de más abajo (línea ~607)
        // solo logueaba el error -- el cliente de WhatsApp se quedaba sin
        // ninguna respuesta, en silencio. Mismo patrón de timeout+fallback ya
        // probado en messageRouter.js, replicado acá.
        const AI_TIMEOUT_MS = 20000;

        // --- Intent Gate (pre-llamada pesada) ---
        // Clasifica el mensaje con un modelo chico (Haiku) ANTES de la IA de
        // ventas/soporte. Falla abierto: si tarda o la key no está, no
        // bloquea ni retrasa la respuesta real (ver intentGate.js). Cuando el
        // cliente pregunta precio/catálogo, agrega una nota de ESTE turno
        // pidiendo no inventar el dato -- nunca toca el customPrompt
        // persistido ni el pipeline del Prompt Wizard.
        const intentGate = require('./intentGate');
        const gateResult = await intentGate.classifyAndGate(processedText);
        const turnAddendum = intentGate.buildTurnAddendum(gateResult);
        const basePrompt = config.customPrompt || config.prompt || null;
        const turnPrompt = basePrompt && turnAddendum ? `${basePrompt}${turnAddendum}` : basePrompt;

        let result;
        try {
            const aiPromise = alexBrain.generateResponse({
                message: text,
                history: history,
                botConfig: {
                    bot_name:     config.companyName,
                    companyName:  config.companyName,
                    // Cross-prompting fix: pass customPrompt directly so alexBrain
                    // uses it as primary identity, not as "additional instructions"
                    customPrompt: turnPrompt,
                    prompt:       turnPrompt,
                    personality: {
                        botName:      config.companyName,
                        systemPrompt: turnPrompt,
                        constitution: config.personality?.constitution || null,
                        demoMode:     config.personality?.demoMode || false,
                        conversionGoal: config.personality?.conversionGoal || null,
                        ctaLink:      config.personality?.ctaLink || null,
                    },
                    voice:      config.voice,
                    tenantId:   config.tenantId,
                    instanceId: instanceId,
                    customerId: remoteJid,
                    remoteJid:  remoteJid,
                },
                // ALEX Inclusive: si el perfil de accesibilidad marcó
                // audio_first: false (perfil senior, sordo/hipoacúsico o con
                // dificultad del habla), nunca responder con nota de voz,
                // sin importar cómo escribió el cliente o si el bot tiene
                // voz activada. Antes este flag se calculaba y se guardaba
                // pero nunca se consultaba acá — el bot igual mandaba audio.
                isAudio: (isAudioMessage || config.voiceEnabled === true) && accessProfile.audio_first !== false
            });
            const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('AI_TIMEOUT')), AI_TIMEOUT_MS));
            result = await Promise.race([aiPromise, timeoutPromise]);
        } catch (aiErr) {
            const isTimeout = aiErr.message === 'AI_TIMEOUT';
            console.error(`❌ [${instanceId}] ${isTimeout ? 'AI TIMEOUT (20s)' : 'Error en alexBrain'} -- respondiendo con fallback en vez de dejar al cliente sin respuesta:`, aiErr.message);
            result = { text: '¡Hola! Disculpame la demora, se me cortó la señal un segundo. Contame, ¿en qué te puedo ayudar?', quotePdfBuffer: null };
        }

        // --- Contact Request Guard (item 5, PENDIENTES-ALEXIO.md) ---
        // Red de seguridad determinística: si el bot está por pedirle
        // teléfono/correo al cliente (riesgo de ban del número), se corta esa
        // oración antes de mandar la respuesta. No depende de que el prompt
        // generado por el Wizard lo respete siempre -- ver contactRequestGuard.js.
        if (result && result.text) {
            const { stripContactRequest } = require('./contactRequestGuard');
            const guarded = stripContactRequest(result.text);
            if (guarded.stripped) {
                console.warn(`⚠️ [${instanceId}] Contact Request Guard: se sacó un pedido de contacto de la respuesta del bot.`);
                result.text = guarded.text;
            }
        }

        // --- ALEX Inclusive: Adapt Response ---
        if (result && result.text) {
            const adapted = inclusiveService.adaptResponse(result.text, accessProfile);
            if (adapted.quickReplies && adapted.quickReplies.length > 0) {
                result.text = adapted.text + '\n\nResponde con:\n' + adapted.quickReplies.map(q => `- ${q}`).join('\n');
            } else {
                result.text = adapted.text;
            }
        }

        // Save AI response to memory (fallback if no Supabase)
        if (result.text && (!tenantId || !isSupabaseEnabled)) {
            history.push({ role: 'assistant', content: result.text });
            conversationMemory.set(memKey, history);
        }

        // --- Handle Limiters (Bot Paused) ---
        if (result.botPaused) {
            console.log(`⏸️ [${config.companyName}] AI Limiter Triggered for ${remoteJid}`);
            await sock.sendMessage(remoteJid, { text: result.text });
            return; // Halt further processing (CRM Sync, audio, logic)
        }

        // --- Lead Extraction & Webhooks (Background) ---
        const normalizedText = normalizeIntentText(processedText);
        const shouldExtract = hasIntentTerm(normalizedText, SALES_INTENT_TERMS)
            || normalizedText.includes('hablar')
            || normalizedText.includes('humano')
            || normalizedText.includes('mail')
            || normalizedText.includes('correo')
            || normalizedText.includes('arroba')
            || (history.filter(h => h.role === 'user').length % 4 === 0);

        if (shouldExtract) {
            alexBrain.extractLeadInfo({ history, systemPrompt: config.customPrompt })
                .then(async (lead) => {
                    if (lead && lead.isLead) {
                        const phoneStr = remoteJid.split('@')[0];

                        // --- LEAD SCORING numérico ---
                        const { scoreLead } = (() => { try { return require('./scoringService'); } catch(e) { return { scoreLead: () => ({ score: 0, signals: [], grade: 'F' }) }; } })();
                        const scoreResult = scoreLead(history, lead.temperature, config.hotLeadCriteria);
                        console.log(`🏆 [${config.companyName}] Lead Score: ${scoreResult.score}/100 (${scoreResult.grade}) — Señales: ${scoreResult.signals.join(', ')}`);

                        let enrichedLead = { 
                            ...lead, 
                            phone: phoneStr, 
                            instanceId, 
                            tenantId, 
                            email_status: "unverified",
                            score: scoreResult.score,
                            score_grade: scoreResult.grade,
                            score_signals: scoreResult.signals
                        };

                        // --- IDENTITY VALIDATION (ZeroBounce) ---
                        if (lead.email && process.env.ZEROBOUNCE_API_KEY) {
                            try {
                                console.log(`🔍 [${config.companyName}] Validando email con ZeroBounce: ${lead.email}`);
                                const zbRes = await axios.get(`https://api.zerobounce.net/v2/validate`, {
                                    params: { api_key: process.env.ZEROBOUNCE_API_KEY, email: lead.email, ip_address: '' },
                                    timeout: 3000 // Timeout corto para no trabar
                                });
                                const status = zbRes.data.status;
                                if (status === 'valid') enrichedLead.email_status = 'verified';
                                else if (status === 'invalid' || status === 'spamtrap') enrichedLead.email_status = 'risky';
                                else enrichedLead.email_status = 'unknown';
                            } catch (e) {
                                console.warn(`⚠️ [${config.companyName}] Error en ZeroBounce, usando Fallback:`, e.message);
                                enrichedLead.email_status = 'failed_vendor';
                            }
                        }


                        // 17 julio 2026: acá había un segundo intento de sync a Hubspot y
                        // GHL que leía config.hubspotAccessToken/config.ghlApiKey -- esos
                        // campos nunca existieron en esa ruta (las credenciales se guardan
                        // anidadas en config.credentials.*, tanto en /connect como en el
                        // hidratado de clientConfigs), así que nunca disparaban, en
                        // silencio (atrapado por el .catch()). No era el único camino: el
                        // sync real de Hubspot/GHL corre bien vía processLeadAsync()
                        // (leadProcessor.js, invocado más abajo en este mismo handler),
                        // que re-lee y desencripta las credenciales directo de la DB en
                        // vez de depender de este objeto en memoria -- ese si funciona.
                        // Se saca el duplicado muerto acá para no arriesgar un doble-sync
                        // si alguien "arregla" el path del campo sin saber que ya hay un
                        // camino funcional en paralelo.

                        // Copper (sin equivalente en leadProcessor.js -- este es el único
                        // lugar que lo sincroniza, por eso se corrige el campo en vez de
                        // sacarlo: config.copperApiKey/copperUserEmail tenían el mismo bug
                        // de path, estaban siempre undefined, Copper nunca sincronizaba).
                        if (config.credentials?.copperApiKey && config.credentials?.copperUserEmail) {
                            copperService.syncContact(phoneStr, lead, { apiKey: config.credentials.copperApiKey, userEmail: config.credentials.copperUserEmail }).catch(e => console.error('CW Error', e.message));
                        }
                        // Generic Webhook (Zapier/Make)
                        if (config.webhookUrl) {
                            try {
                                await axios.post(config.webhookUrl, enrichedLead, { timeout: 5000 });
                            } catch (err) {
                                console.warn(`⚠️ [Webhook Error] ${config.companyName}: falló envío a ${config.webhookUrl}`);
                            }
                        }
                    }
                }).catch(err => console.error(`⚠️ [Extraction Error] ${config.companyName}:`, err.message));
        }

        console.log(`🤖 [${config.companyName}] AI Result:`, !!result.text, 'Audio:', !!result.audioBuffer);
        logBotEvent(instanceId, 'info', `Respuesta IA generada (${result.trace?.model || 'unknown'})`, { model: result.trace?.model, hasAudio: !!result.audioBuffer });
        if (result.trace?.model) trackAiUsage(instanceId, result.trace.model, result.trace?.tokens || 0);

        if (result.text) {
            console.log(`🧠 [${config.companyName}] Texto generado:`, result.text.substring(0, 100));

            if (result.audioBuffer) {
                console.log(`🔊 [${config.companyName}] Se generó audio, procesando envío de nota de voz.`);
            }

            if (tenantId && isSupabaseEnabled) {
                // Translate AI response for human agent if needed
                const aiTranslation = await alexBrain.translateIncomingMessage(result.text, 'es');
                const uiContent = aiTranslation.translated || result.text;

                // Log outbound message and run Shadow Audit
                const msgContent = result.audioBuffer ? `[AUDIO] ${uiContent}` : uiContent;

                supabase.from('messages').insert({
                    instance_id: instanceId,
                    tenant_id: tenantId,
                    remote_jid: remoteJid,
                    direction: 'OUTBOUND',
                    message_type: result.audioBuffer ? 'audio' : 'text',
                    content: msgContent,
                    content_original: result.text
                }).select().then(({ data, error }) => {
                    if (!error && data && data.length > 0) {
                        const messageId = data[0].id;
                        // Trigger async shadow compliance audit (doesn't block response)
                        alexBrain.runComplianceAudit({
                            messageContent: processedText, // User's message (translated if needed)
                            aiResponse: result.text,       // AI's generated response
                            systemPrompt: config.customPrompt,
                            tenantId,
                            instanceId,
                            messageId,
                            supabase
                        }).catch(e => console.error('Shadow Audit unhandled rejection:', e));
                    }
                });

                // Increment Usage
                const tokenUsage = result.trace?.usage?.totalTokens || 150;
                await supabase.rpc('increment_tenant_usage', {
                    t_id: tenantId, msg_incr: 1, tk_incr: tokenUsage
                }).then(({ error }) => {
                    if (error) {
                        // If RPC not created, fallback to normal upsert
                        supabase.from(usageTable).upsert({
                            tenant_id: tenantId,
                            messages_sent: usage.messages_sent + 1,
                            tokens_consumed: (usage.tokens_consumed || 0) + tokenUsage,
                            plan_limit: usage.plan_limit,
                            updated_at: new Date().toISOString()
                        }).then(() => { });
                    }
                });
            }
        }

        // Send response (Audio or Text)
        let finalStatus = 'success';
        let errorMessage = null;
        
        try {
            // Resolve adapter from instanceId
            const adapter = activeSessions.get(instanceId);
            if (!adapter) {
                console.warn(`⚠️ [${instanceId}] No adapter found for background response. Attempting fallback with direct sock.`);
                if (result.quotePdfBuffer) {
                    await sock.sendMessage(remoteJid, { document: result.quotePdfBuffer, mimetype: 'application/pdf', fileName: 'Cotizacion.pdf' });
                }
                if (result.audioBuffer) {
                    await sock.sendMessage(remoteJid, { audio: result.audioBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true });
                } else if (result.text) {
                    await sock.sendMessage(remoteJid, { text: result.text });
                }
            } else {
                if (result.quotePdfBuffer) {
                    if (typeof adapter.sendDocument === 'function') {
                        await adapter.sendDocument(remoteJid, result.quotePdfBuffer, 'Cotizacion.pdf');
                    } else if (adapter.sock) {
                        await adapter.sock.sendMessage(remoteJid, { document: result.quotePdfBuffer, mimetype: 'application/pdf', fileName: 'Cotizacion.pdf' });
                    }
                }
                if (result.audioBuffer) {
                    // Send voice note if audio was generated
                    await new Promise(resolve => setTimeout(resolve, 500));
                    try {
                        if (typeof adapter.sendVoiceNote === 'function') {
                            await adapter.sendVoiceNote(remoteJid, result.audioBuffer);
                            console.log(`🔊 [${config.companyName}] Audio enviado con éxito a: ${remoteJid}`);
                        } else {
                            throw new Error('El adapter no soporta sendVoiceNote');
                        }
                    } catch (audioErr) {
                        console.error(`❌ [${config.companyName}] Error fatal al enviar el audio por WhatsApp:`, audioErr);
                        console.warn(`⚠️ Enviando texto como fallback de emergencia.`);
                        await adapter.sendMessage(remoteJid, result.text);
                    }
                } else {
                    // Solo enviar texto si NO se generó audio
                    await adapter.sendMessage(remoteJid, result.text);
                    console.log(`✅ [${config.companyName}] Mensaje de texto enviado a: ${remoteJid}`);
                }
            }
        } catch (deliveryErr) {
            finalStatus = 'error';
            errorMessage = deliveryErr.message;
            console.error(`❌ [${instanceId}] Error de entrega:`, deliveryErr.message);
        }

        trackEvent({ instance_id: instanceId, channel: 'whatsapp', status: finalStatus, latency_ms: Date.now() - waProcessingStart, error_message: errorMessage });

        // --- Lead Processing (Non-blocking) ---
        // Analyze the conversation to classify the lead for CRM
        try {
            const { processLeadAsync } = require('./leadProcessor');
            processLeadAsync(tenantId, instanceId, remoteJid, history, 'baileys').catch(e => {
                console.warn(`⚠️ [${instanceId}] Lead processing error (non-blocking):`, e.message);
            });
        } catch (lpErr) {
            // leadProcessor module may not exist, skip silently
        }
    } catch (err) {
        trackEvent({ instance_id: instanceId, channel: 'whatsapp', status: 'error', latency_ms: Date.now() - waProcessingStart, error_message: err.message });
        console.error(`❌ [${instanceId}] Error general procesando mensaje:`, err.message);
    }
}

/**
 * Unified connection engine for ALL channels (WhatsApp, Discord, TikTok, etc.)
 */
const startBotInstance = async (instanceId, config, res = null) => {
    const provider = (config.provider || 'baileys').toLowerCase();

    // ── MAX_BOTS hard cap (prevent server OOM) ────────────────────────────────
    const MAX_BOTS = parseInt(process.env.MAX_BOTS || '20', 10);
    const activeCount = activeSessions.size;
    if (!activeSessions.has(instanceId) && activeCount >= MAX_BOTS) {
        const errMsg = `Servidor lleno. Límite de ${MAX_BOTS} bots activos alcanzado. Contacta a soporte para escalar.`;
        console.error(`🚫 [MAX_BOTS] ${errMsg} (active: ${activeCount})`);
        if (res) return res.status(503).json({ error: errMsg, code: 'MAX_BOTS_REACHED' });
        throw new Error(errMsg);
    }

    // ── MAX_BOTS_PER_TENANT (13 nov 2026 -- blast-radius containment) ────────
    // El cap global de arriba protege la memoria del proceso, pero no evita
    // que UN tenant reconectando en loop (o con muchos bots mal configurados)
    // consuma todo el cupo de MAX_BOTS y deje sin lugar a los demás tenants
    // en el mismo proceso compartido. Default bajo a propósito -- un tenant
    // real raramente necesita más de un puñado de bots simultáneos; se
    // puede subir por env var sin tocar código si hace falta.
    const MAX_BOTS_PER_TENANT = parseInt(process.env.MAX_BOTS_PER_TENANT || '5', 10);
    if (config.tenantId && !activeSessions.has(instanceId)) {
        let tenantActiveCount = 0;
        for (const cfg of clientConfigs.values()) {
            if (cfg?.tenantId === config.tenantId) tenantActiveCount++;
        }
        if (tenantActiveCount >= MAX_BOTS_PER_TENANT) {
            const errMsg = `Límite de ${MAX_BOTS_PER_TENANT} bots simultáneos por cuenta alcanzado. Borrá o pausá alguno antes de crear otro.`;
            console.error(`🚫 [MAX_BOTS_PER_TENANT] tenant ${config.tenantId} en ${tenantActiveCount}/${MAX_BOTS_PER_TENANT}`);
            if (res) return res.status(429).json({ error: errMsg, code: 'TENANT_BOT_LIMIT_REACHED' });
            throw new Error(errMsg);
        }
    }

    // Baileys requires a special flow for QR generation
    if (provider === 'baileys') {
        const isolationManager = require('../utils/tenantIsolation');
        return isolationManager.registerInstance(instanceId, () => connectToWhatsApp(instanceId, config, res));
    }

    // For Cloud/Bot providers (Discord, Meta, TikTok, etc.)
    try {
        const { getAdapter } = require('./adapterFactory');
        
        const hooks = {
            trackEvent
        };

        const adapter = getAdapter(config, null, hooks);
        if (!adapter) throw new Error(`Could not create adapter for ${provider}`);

        // Register in active sessions immediately
        activeSessions.set(instanceId, adapter);
        clientConfigs.set(instanceId, config);

        // If adapter has persistent connection (like Discord), initialize it
        if (typeof adapter.init === 'function') {
            adapter.init().catch(err => {
                console.error(`❌ [${instanceId}] Adapter init failed:`, err.message);
            });
        } else {
            // Static adapters (just metadata-based or webhook-based)
            updateSessionStatus(instanceId, 'online', {
                companyName: config.companyName,
                provider
            });
        }

        if (res && !res.headersSent) {
            res.json({
                success: true,
                instance_id: instanceId,
                provider,
                message: `Conector ${provider} inicializado correctamente.`
            });
        }
    } catch (err) {
        console.error(`❌ [${instanceId}] startBotInstance failed:`, err.message);
        if (res && !res.headersSent) {
            res.status(500).json({ error: `Error inicializando ${provider}: ${err.message}` });
        }
        throw err;
    }
};

// --- CONNECT FUNCTION (Hardened V5 with Locking) ---
async function connectToWhatsApp(instanceId, config, res = null) {
    const currentState = connectionStates.get(instanceId);
    if (currentState === 'connecting' || currentState === 'online') {
        console.warn(`⚠️ [${instanceId}] Intento de conexión duplicado detectado (Estado: ${currentState}). Ignorando.`);
        if (res && !res.headersSent) res.status(409).json({ error: 'Ya existe una conexión en curso para este bot.' });
        return;
    }

    // 1 oct 2026: ruteo real por worker (ver plan en
    // elegant-pondering-babbage.md, CLAUDE.md sección 99) -- antes de
    // intentar el lock/socket, confirmar que este proceso es el worker
    // asignado a este tenant. Fail-open (ver workerOwnership.js) hasta que
    // el dueño setee WORKER_ID a mano en Render -- sin eso, no cambia nada.
    const { isResponsibleForTenant, getDefaultWorkerId } = require('./whatsapp/workerOwnership');
    if (config.tenantId && !(await isResponsibleForTenant(config.tenantId))) {
        const msg = `Este tenant está asignado a otro worker (no ${process.env.WORKER_ID || getDefaultWorkerId()}) -- conectate desde la URL del worker correcto.`;
        console.warn(`⚠️ [${instanceId}] Intento de conectar un tenant no asignado a este worker. Rechazado.`);
        if (res && !res.headersSent) res.status(503).json({ error: msg, code: 'WRONG_WORKER' });
        return;
    }

    // 1. Acquire Distributed Lock (SaaS Multi-instance safety)
    const lockKey = `lock:wa:connect:${instanceId}`;
    const hasLock = await acquireLock(lockKey, 90000); // 90s lock
    if (!hasLock) {
        console.warn(`⚠️ [${instanceId}] No se pudo obtener el lock de conexión. ¿Otro worker está conectando?`);
        if (res && !res.headersSent) res.status(423).json({ error: 'Operación en curso por otro worker. Espera 60s.' });
        return;
    }

    // 5 sept 2026: watchdog contra handshake colgado. Si `connection.update`
    // nunca dispara 'close' ni 'open' (silencio total del lado de WhatsApp --
    // visto en producción con el bot real del dueño, ~23 min sin resolver),
    // el estado quedaba en 'connecting' PARA SIEMPRE -- cada /connect
    // siguiente chocaba con el guard de la línea de arriba y devolvía 409
    // sin reintentar nada, requiriendo reiniciar el proceso a mano. Se
    // limpia en los 3 puntos donde la conexión SÍ se resuelve (close, open,
    // catch externo) para no interferir con el camino normal.
    let stuckWatchdog = null;
    const armStuckWatchdog = () => {
        clearTimeout(stuckWatchdog);
        stuckWatchdog = setTimeout(() => {
            if (connectionStates.get(instanceId) === 'connecting') {
                console.warn(`⚠️ [${instanceId}] Watchdog: handshake colgado >100s sin 'close'/'open' -- reseteando estado para permitir reintento.`);
                connectionStates.delete(instanceId);
                releaseLock(lockKey).catch(() => null);
            }
        }, 100000);
    };

    try {
        connectionStates.set(instanceId, 'connecting');
        armStuckWatchdog();
        const { makeWASocket, DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
        const { HttpsProxyAgent } = require('https-proxy-agent');
        clientConfigs.set(instanceId, config);

        let state, saveCreds, clearState;

        if (isSupabaseEnabled) {
            const authStore = await useSupabaseAuthState(instanceId, supabase);
            state = authStore.state;
            saveCreds = authStore.saveCreds;
            clearState = authStore.clearState;
        } else {
            const sessionPath = `${sessionsDir}/${instanceId}`;
            const localAuth = await useMultiFileAuthState(sessionPath);
            state = localAuth.state;
            saveCreds = localAuth.saveCreds;
            clearState = () => fs.rmSync(sessionPath, { recursive: true, force: true });
        }

        let version;
        try {
            const versionInfo = await fetchLatestBaileysVersion();
            version = versionInfo.version;
        } catch (e) {
            version = [2, 3000, 1015901307];
        }

        // Setup optional proxy agent for WhatsApp CDN & socket
        const proxyUrl = process.env.PROXY_URL || process.env.HTTPS_PROXY || process.env.HTTPS_PROXY?.toLowerCase() || process.env.HTTP_PROXY || process.env.HTTP_PROXY?.toLowerCase();
        let agent = undefined;
        if (proxyUrl) {
            try {
                console.log(`🔌 [PROXY] Routing Baileys WhatsApp connection through: ${proxyUrl}`);
                agent = new HttpsProxyAgent(proxyUrl);
            } catch (err) {
                console.error(`❌ [PROXY] Failed to parse PROXY_URL:`, err.message);
            }
        }

        const sock = makeWASocket({
            auth: state,
            version,
            printQRInTerminal: false,
            logger: pino({ level: 'silent' }),
            browser: ['Windows', 'Chrome', '20.0.04'],
            connectTimeoutMs: 120000,
            keepAliveIntervalMs: 30000,
            maxMsgRetryCount: 5,
            agent,
            fetchAgent: agent,
        });

        whatsappSockets.set(instanceId, sock);
        const { BaileysAdapter } = require('./adapterFactory');
        activeSessions.set(instanceId, new BaileysAdapter(instanceId, whatsappSockets));

        await updateSessionStatus(instanceId, 'connecting', { companyName: config.companyName });
        console.log(`🔄 [${instanceId}] Iniciando conexión para ${config.companyName || 'ALEX IO'}...`);

        // 13 nov 2026: alternativa al QR -- vincular tipeando un código de 8
        // dígitos en el teléfono (WhatsApp -> Dispositivos vinculados ->
        // Vincular con número de teléfono), soportada nativamente por
        // Baileys (sock.requestPairingCode). Solo aplica si todavía no hay
        // sesión registrada -- si ya está registrado, no tiene sentido pedir
        // un código nuevo. Cuando está activo, el 'qr' de abajo se ignora a
        // propósito para no pisar el estado 'pairing_code_ready' con uno
        // 'qr_ready' si WhatsApp llega a emitir ambos.
        const usingPairingCode = !!(config.pairingPhoneNumber && !state.creds.registered);

        sock.ev.on('connection.update', async (update) => {
          // 13 nov 2026: todo el cuerpo de este listener estaba fuera del
          // try/catch de connectToWhatsApp() -- para cuando Baileys dispara
          // este evento, esa función ya retornó (el sock.ev.on ya quedó
          // registrado), así que cualquier throw acá (ej. releaseLock()
          // fallando por un corte de Redis) se convertía en un
          // unhandledRejection REAL, y lifecycle/shutdown.js tumba TODO el
          // proceso -- todos los tenants, no solo este -- ante cualquier
          // unhandledRejection en producción. Mismo criterio que
          // tenantIsolation.js ya usa para el arranque: loguear y NO
          // propagar, nunca dejar que un fallo de un tenant tire abajo a
          // los demás.
          try {
            const { connection, lastDisconnect, qr } = update;
            const closeCode = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.statusCode || null;

            if (qr) {
                // Baileys reemite un QR nuevo cada ~20s mientras espera el
                // escaneo -- reiniciar el watchdog acá evita que se dispare
                // mientras la conexión está genuinamente viva esperando al
                // usuario, en vez de reservarlo solo para el caso real de
                // "nunca pasó nada".
                armStuckWatchdog();

                // 14 nov 2026: requestPairingCode() se movió a este punto --
                // adentro de connection.update, disparado por el evento 'qr' --
                // siguiendo EXACTO el ejemplo oficial del repo de Baileys
                // (Example/example.ts, rama master, confirmado vía WebFetch):
                //   if (qr) { if (usePairingCode && !sock.authState.creds.registered) {
                //       const code = await sock.requestPairingCode(phoneNumber) } }
                // Antes se llamaba por separado, justo después de registrar los
                // listeners, SIN esperar a este evento -- el socket todavía no
                // estaba listo en ese momento, lo que causaba toda la
                // inestabilidad de esta noche (código que desaparecía,
                // reconexiones superpuestas compitiendo entre sí).
                if (usingPairingCode && !sock.authState.creds.registered) {
                    sock.requestPairingCode(config.pairingPhoneNumber)
                        .then(async (code) => {
                            await updateSessionStatus(instanceId, 'pairing_code_ready', {
                                companyName: config.companyName,
                                qr_code: code
                            });
                            if (res && !res.headersSent) {
                                res.json({ success: true, pairing_code: code, instance_id: instanceId });
                            }
                        })
                        .catch((pairErr) => {
                            console.error(`❌ [${instanceId}] No se pudo generar el código de vinculación:`, pairErr.message);
                            if (res && !res.headersSent) {
                                res.status(500).json({ error: 'No se pudo generar el código de vinculación: ' + pairErr.message });
                            }
                        });
                } else if (!usingPairingCode) {
                    QRCode.toDataURL(qr)
                        .then(async (url) => {
                            await updateSessionStatus(instanceId, 'qr_ready', {
                                companyName: config.companyName,
                                qr_code: url
                            });
                            if (res && !res.headersSent) {
                                res.json({ success: true, qr_code: url, instance_id: instanceId });
                            }
                        })
                        .catch((error) => console.error(`❌ [${instanceId}] QR Error:`, error.message));
                }
            }

            if (connection === 'close') {
                clearTimeout(stuckWatchdog);
                connectionStates.set(instanceId, 'failed');
                await releaseLock(lockKey); // Release lock on failure to allow retry

                // 14 nov 2026: acá vivía un updateSessionStatus(..., 'disconnected',
                // { qr_code: null }) incondicional, apenas cerraba la conexión --
                // ANTES de decidir si iba a reintentar en unos segundos. Con el
                // código de vinculación por teléfono, Baileys cierra y reabre la
                // conexión como parte NORMAL del protocolo (no es una falla real),
                // así que esto borraba el código de la pantalla del dueño antes de
                // que llegara a tipearlo en el teléfono -- "el código desaparece en
                // segundos", confirmado en vivo. Ahora cada rama de abajo decide por
                // sí misma si corresponde borrar el estado (fatal/logout sí, un
                // reintento en curso no).
                // 18 nov 2026 (BB2): 440 ("connectionReplaced" en Baileys)
                // es un conflicto de sesión -- el mismo número se conectó
                // desde otro lado -- no un logout. Tratarlo como fatal
                // borraba las credenciales y forzaba un QR nuevo sin
                // necesidad. Lógica extraída a disconnectClassifier.js
                // (testeable sin requerir este archivo completo).
                const { isFatal, isLoggedOut, isConflict, shouldReconnect } = classifyDisconnect(closeCode, DisconnectReason.loggedOut);
                const attempts = (reconnectAttempts.get(instanceId) || 0) + 1;
                reconnectAttempts.set(instanceId, attempts);

                // 18 nov 2026 (BB2, verdict del dueño): evitar el daño (no
                // borrar credenciales) no alcanza si el panel no puede
                // distinguirlo de una caída de red cualquiera -- mismo
                // "reconectando..." en loop, dueño sin forma de saber que
                // tiene una segunda sesión abierta en otro lado. Estado
                // 'conflict' propio, con mensaje explícito, antes de
                // programar el mismo reintento con backoff de siempre.
                if (isConflict) {
                    updateSessionStatus(instanceId, 'conflict', {
                        companyName: config.companyName,
                        error: 'El número está conectado en otro dispositivo. Cerrá la otra sesión o esperá unos minutos.'
                    }).catch(() => null);
                }

                if (isFatal || isLoggedOut) {
                    // Si el bot fue desconectado del teléfono (401) o hay error fatal, limpiamos credenciales para forzar nuevo QR
                    if (clearState) clearState().catch(() => null);
                    
                    updateSessionStatus(instanceId, isLoggedOut ? 'disconnected' : `fatal_error_${closeCode}`, {
                        companyName: config.companyName,
                        qr_code: null,
                        error: isLoggedOut ? 'Sesión cerrada desde el teléfono. Requiere escanear QR nuevamente.' : `Error fatal ${closeCode}. Reautentica.`
                    }).catch(() => null);
                    
                    if (res && !res.headersSent) {
                        res.status(isLoggedOut ? 401 : 503).json({ 
                            error: isLoggedOut ? 'Sesión expirada o cerrada. Recarga para ver el nuevo QR.' : `Error fatal ${closeCode}`, 
                            instance_id: instanceId,
                            require_new_qr: true
                        });
                    }
                    clearSessionRuntime(instanceId);
                } else if (shouldReconnect && attempts <= maxReconnectAttempts) {
                    const delay = Math.min(5000 * Math.pow(2, attempts - 1), 60000);
                    console.log(`🔁 [${instanceId}] Reintentando en ${delay / 1000}s... (code=${closeCode}, usingPairingCode=${usingPairingCode})`);
                    setTimeout(() => {
                        connectionStates.delete(instanceId); // Reset state for retry
                        connectToWhatsApp(instanceId, config, null).catch(retryErr => {
                            console.error(`❌ [${instanceId}] Reintento de conexión falló:`, retryErr.message);
                        });
                    }, delay);
                } else {
                    updateSessionStatus(instanceId, 'failed_max_retries', { companyName: config.companyName }).catch(() => null);
                    if (res && !res.headersSent) res.status(503).json({ error: 'Máximo de reintentos alcanzado', instance_id: instanceId });
                    clearSessionRuntime(instanceId);
                }
            } else if (connection === 'open') {
            clearTimeout(stuckWatchdog);
            connectionStates.set(instanceId, 'online');
            await releaseLock(lockKey); // Success! Release lock.
            reconnectAttempts.set(instanceId, 0);
            updateSessionStatus(instanceId, 'online', { companyName: config.companyName, qr_code: null }).catch(() => null);
            console.log(`✅ [${instanceId}] ${config.companyName} ONLINE!`);
        }
          } catch (listenerErr) {
            // Nunca propagar -- un throw acá (ej. releaseLock() fallando)
            // se iría como unhandledRejection y tumbaría el proceso entero
            // (ver nota arriba). Se loguea, se intenta liberar el lock y
            // resetear el estado best-effort, y se avisa por el mismo canal
            // que ya usa tenantIsolation.js (tabla bot_error_logs) para que
            // el SuperAdmin lo vea -- sin eso, esta clase de fallo quedaba
            // invisible salvo por el log crudo de Render.
            console.error(`❌ [${instanceId}] connection.update listener crash:`, listenerErr.message);
            releaseLock(lockKey).catch(() => null);
            connectionStates.set(instanceId, 'failed');
            try {
                require('../utils/tenantIsolation').notifyError(instanceId, listenerErr);
            } catch (e) { /* best-effort */ }
          }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', ({ messages, type }) => {
        // 17 nov 2026 (BB1): 'append' es el historial que Baileys
        // sincroniza al reconectar. Si se procesa como 'notify' (mensaje
        // nuevo real), el bot contesta conversaciones de días atrás.
        if (isHistoricalMessageSync(type)) {
            console.log(`ℹ️ [${instanceId}] Ignorando ${messages.length} mensaje(s) de historial (type=${type})`);
            return;
        }
        messages.forEach(msg => {
            handleQRMessage(sock, msg, instanceId).catch(err => {
                console.error(`❌ [${instanceId}] Message Error:`, err.message);
            });
        });
    });

    // Segundo listener, independiente de handleQRMessage() -- mensajes de
    // grupo (ignorados por completo en el flujo de arriba). Ver
    // whatsappGroupService.js.
    sock.ev.on('messages.upsert', ({ messages, type }) => {
        // 17 nov 2026 (BB1): mismo guard que el listener de arriba -- sin
        // esto, el historial sincronizado al reconectar también dispara
        // respuestas de grupo viejas.
        if (isHistoricalMessageSync(type)) return;
        messages.forEach(msg => {
            handleGroupMessage(sock, msg, instanceId).catch(err => {
                console.error(`❌ [${instanceId}] Group Message Error:`, err.message);
            });
        });
    });

    return sock;
} catch (err) {
    clearTimeout(stuckWatchdog);
    console.error(`❌ [${instanceId}] Critical connection crash:`, err.message);
    await releaseLock(lockKey);
    connectionStates.set(instanceId, 'failed');
    throw err;
}
}

// --- ENDPOINTS ---
router.post('/connect', async (req, res) => {
    const {
        companyName, customPrompt, voice, maxWords, maxMessages,
        provider = 'baileys',
        phoneNumber, // 13 nov 2026: vincular con código en vez de QR (Baileys requestPairingCode)
        metaPhoneNumberId, metaAccessToken, metaVerifyToken,
        tiktokAccessToken, discordToken,
        redditClientId, redditClientSecret, redditUsername, redditPassword,
        hubspotAccessToken, copperApiKey, copperUserEmail, ghlApiKey,
        dialogApiKey
    } = req.body || {};
    const cleanName = String(companyName || '').trim();

    if (!cleanName) {
        return res.status(400).json({ error: 'companyName es requerido.' });
    }

    // 18 julio 2026: escalera de 3 niveles por plan (FREE/STARTER solo
    // Baileys, PRO +Discord/Telegram/Email, ENTERPRISE todo) -- antes no
    // existía ninguna restricción por plan acá, cualquier tenant podía
    // conectar Meta/360dialog/Discord/TikTok/Reddit con solo mandar las
    // credenciales en el body.
    if (!isChannelAllowedForPlan(provider, req.tenant?.plan) || hasPremiumChannelFields(req.body, req.tenant?.plan)) {
        return res.status(403).json({
            error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
            code: 'INSUFFICIENT_PLAN'
        });
    }

    const requestedInstanceId = String(req.body?.instanceId || req.body?.instance_id || '').trim();
    const safeRequestedId = /^[a-zA-Z0-9_-]{8,80}$/.test(requestedInstanceId) ? requestedInstanceId : null;
    const instanceId = safeRequestedId || `alex_${Date.now()}`;
    const effectiveTenantId = req.tenant?.id;

    // 14 julio 2026: se sacó la "limpieza de duplicados" que corría acá --
    // borraba PERMANENTEMENTE (DB + disco) cualquier otro bot del mismo
    // tenant con un instanceId distinto al que se estaba por crear. Eso
    // hacía imposible tener 2 bots para un mismo cliente (ej. varias
    // clínicas/productos): el primero se borraba solo al conectar el
    // segundo. El dueño confirmó que el plan limita mensajes/conversaciones,
    // no cantidad de bots -- y el resto del stack (GET /api/saas/bots,
    // selector de bots en SaasDashboard.jsx) ya soporta múltiples bots por
    // tenant sin cambios. Si en el futuro hace falta evitar 2 conexiones
    // Baileys para el MISMO número de WhatsApp, ese chequeo debería ser
    // específico por número/proveedor, no "matar cualquier otro bot".

    // 1. Prepare credentials object for encryption
    const credentials = {
        metaPhoneNumberId,
        metaAccessToken,
        metaVerifyToken,
        tiktokAccessToken,
        discordToken,
        redditClientId,
        redditClientSecret,
        redditUsername,
        redditPassword,
        hubspotAccessToken,
        copperApiKey,
        ghlApiKey,
        dialogApiKey
    };

    // Filter out undefined/empty
    const filteredCreds = {};
    for (const [k, v] of Object.entries(credentials)) {
        if (v) filteredCreds[k] = v;
    }

    // 2. Encrypt
    const credentials_encrypted = Object.keys(filteredCreds).length > 0
        ? filteredCreds // Will be JSONB-ified by Supabase client, but we should secure it.
        : null;

    // NOTE: For true production security, we encrypt each string inside the object before sending to JSONB
    const securedCreds = {};
    if (credentials_encrypted) {
        try {
            const { encrypt } = require('../utils/encryptionHelper');
            for (const [k, v] of Object.entries(credentials_encrypted)) {
                 securedCreds[k] = encrypt(String(v));
            }
        } catch (encErr) {
            console.warn('⚠️ [CONNECT] Could not encrypt credentials:', encErr.message);
        }
    }

    // 3. Resolve external mapping key
    let external_mapping_key = null;
    if (provider === 'meta' || provider === 'whatsapp_cloud') external_mapping_key = metaPhoneNumberId;
    else if (provider === 'tiktok') external_mapping_key = req.body.tiktokSellerId || tiktokAccessToken;
    else if (provider === 'discord') external_mapping_key = req.body.discordGuildId || discordToken;
    else if (provider === 'reddit') external_mapping_key = redditUsername;

    let isReconnectingOwnBot = false;
    if (safeRequestedId && supabase && effectiveTenantId) {
        try {
            const { data: existingSession } = await supabase
                .from('whatsapp_sessions')
                .select('instance_id,tenant_id')
                .eq('instance_id', safeRequestedId)
                .maybeSingle();
            if (existingSession?.tenant_id && existingSession.tenant_id !== effectiveTenantId) {
                return res.status(403).json({ error: 'No tienes permisos para reutilizar esta instancia.' });
            }
            isReconnectingOwnBot = !!existingSession;
        } catch (e) {
            console.warn('⚠️ [CONNECT] Could not validate requested instance ownership:', e.message);
        }
    }

    // 20 julio 2026: límite de cantidad de bots por plan -- solo aplica si
    // esto crea un bot NUEVO (instanceId inexistente o generado acá).
    // Reconectar un bot ya propio (mismo instanceId, ej. tras un rescan de
    // QR) no debe contar como "crear otro bot".
    if (!isReconnectingOwnBot && supabase && effectiveTenantId) {
        try {
            const botLimit = getBotLimit(req.tenant?.plan);
            const currentBotCount = await countTenantBots(supabase, effectiveTenantId);
            if (currentBotCount >= botLimit) {
                return res.status(403).json({
                    error: `Tu plan permite hasta ${botLimit} bot${botLimit === 1 ? '' : 's'}. Actualizá tu plan en alexio.online para crear más.`,
                    code: 'BOT_LIMIT_REACHED'
                });
            }
        } catch (e) {
            // Fail-open: un error de conteo no debe bloquear a un tenant
            // legítimo por una falla transitoria de la base -- se loguea
            // para investigar, no se corta la creación.
            console.warn('⚠️ [CONNECT] Could not check bot limit (failing open):', e.message);
        }
    }

    const config = {
        companyName: cleanName,
        customPrompt,
        voice: voice || 'onyx',
        maxWords: maxWords || 50,
        maxMessages: maxMessages || 10,
        provider,
        tenantId: effectiveTenantId,
        ownerEmail: req.tenant?.email || '',
        credentials: filteredCreds, // Plain for memory use
        external_mapping_key,
        pairingPhoneNumber: String(phoneNumber || '').replace(/\D/g, '') || null
    };

    try {
        if (provider !== 'baileys') {
            clientConfigs.set(instanceId, config);
            await updateSessionStatus(instanceId, 'configured_cloud', {
                companyName: cleanName,
                provider,
                credentials_encrypted: securedCreds,
                external_mapping_key,
                qr_code: null
            });

            return res.json({
                success: true,
                instance_id: instanceId,
                provider,
                message: provider === 'meta'
                    ? 'Bot configurado para Meta Cloud API. Configura webhook y token en backend.'
                    : 'Bot configurado para 360Dialog. Configura webhook y credenciales en backend.'
            });
        }

        await startBotInstance(instanceId, config, res);

        const timeoutHandle = setTimeout(async () => {
            if (!res.headersSent) {
                await updateSessionStatus(instanceId, 'timeout_waiting_qr', {
                    companyName: cleanName,
                    provider,
                    qr_code: null
                });

                res.status(408).json({
                    error: 'Timeout waiting for QR. WhatsApp tardó mucho en responder, intenta nuevamente en unos segundos.',
                    instance_id: instanceId
                });
            }
        }, 60000);

        res.on('close', () => clearTimeout(timeoutHandle));
        res.on('finish', () => clearTimeout(timeoutHandle));
    } catch (err) {
        console.error(`❌ [${instanceId}] Connect failed:`, err.message);
        await updateSessionStatus(instanceId, 'error_connecting', {
            companyName: cleanName,
            provider,
            qr_code: null
        });
        res.status(500).json({ error: err.message });
    }
});

// POST /disconnect and POST /config/:instanceId — extracted to
// routes/saas/connectionRoutes.js (refactor: task #35, no behavior
// change; same relative paths as before).
router.use(require('../routes/saas/connectionRoutes'));

/**
 * Perform operational actions on a bot instance (Pause, Resume, Reconnect)
 */
/**
 * Force-restart a bot instance (Clears session state and triggers new QR for Baileys)
 */
router.post('/instance/:instanceId/restart', async (req, res) => {
    const { instanceId } = req.params;
    if (forbidIfNotOwner(req, res, instanceId)) return;

    try {
        const config = clientConfigs.get(instanceId) || sessionStatus.get(instanceId);
        if (!config) return res.status(404).json({ error: 'Instancia no encontrada.' });

        console.log(`🔄 [${instanceId}] Restart requested from Dashboard. Clearing state...`);
        logBotEvent(instanceId, 'connection', 'Restart manual solicitado (Limpieza de estado)');

        // 1. Terminate existing socket cleanly
        const existingSock = activeSessions.get(instanceId);
        if (existingSock) {
            try { existingSock.logout(); } catch (_) {}
            try { existingSock.end?.(); } catch (_) {}
            activeSessions.delete(instanceId);
        }

        // 2. Clear Adapter Cache (Cloud/Multi-channel compatibility)
        const { clearAdapterCache } = require('./adapterFactory');
        clearAdapterCache(instanceId);

        // 3. Clear Auth State (Baileys specific)
        if (isSupabaseEnabled) {
            const authStore = await useSupabaseAuthState(instanceId, supabase);
            if (authStore.clearState) await authStore.clearState();
        } else {
            const sessionPath = `${sessionsDir}/${instanceId}`;
            if (fs.existsSync(sessionPath)) fs.rmSync(sessionPath, { recursive: true, force: true });
        }

        // 4. Reset operation states
        reconnectAttempts.set(instanceId, 0);
        // 14 nov 2026: sin este delete, un /restart pedido MIENTRAS el intento
        // anterior todavía estaba en 'connecting' (ej. recién pediste un QR
        // nuevo y antes de que termine querés probar el código por teléfono)
        // chocaba con el guard del principio de connectToWhatsApp() -- éste
        // limpiaba el socket/credenciales de arriba pero la reconexión de
        // abajo quedaba en un no-op silencioso, dejando la instancia en un
        // limbo. Confirmado en vivo: "Ya existe una conexión en curso para
        // este bot" al pedir el código justo después de un restart.
        connectionStates.delete(instanceId);
        await updateSessionStatus(instanceId, 'connecting', {
            companyName: config.companyName,
            provider: config.provider || 'baileys',
            qr_code: null
        });

        // 5. Re-trigger connection in background (frontend will poll /status)
        connectToWhatsApp(instanceId, config).catch(e => {
            console.error(`❌ [${instanceId}] Restart connection failed:`, e.message);
        });

        return res.json({ success: true, message: 'Instancia reiniciada. Generando nuevo QR...' });
    } catch (error) {
        console.error(`❌ [${instanceId}] Error en /restart:`, error);
        return res.status(500).json({ error: error.message });
    }
});

router.post('/action/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    const { action } = req.body;
    
    if (forbidIfNotOwner(req, res, instanceId)) return;

    try {
        switch (action) {
            case 'pause':
                operationalState.pause(instanceId);
                logBotEvent(instanceId, 'system', 'Bot paused by user/SRE');
                break;
            case 'resume':
                operationalState.resume(instanceId);
                logBotEvent(instanceId, 'system', 'Bot resumed by user/SRE');
                break;
            case 'reconnect':
                // For Cloud/Social bots, clearing cache in AdapterFactory forces a new instance with fresh creds
                const { clearAdapterCache } = require('./adapterFactory');
                clearAdapterCache(instanceId);
                
                // For Baileys bots, trigger a manual connection attempt without deleting the folder
                const config = clientConfigs.get(instanceId);
                if (config && config.provider === 'baileys') {
                    console.log(`📡 [${instanceId}] Manual soft-reconnect triggered from Dashboard`);
                    connectToWhatsApp(instanceId, config, null).catch(e => {
                        console.error(`❌ [${instanceId}] Soft-reconnect failed:`, e.message);
                    });
                }

                logBotEvent(instanceId, 'system', 'Bot re-initialization triggered');
                break;
            case 'disconnect':
                // 14 nov 2026: el dashboard solo tenía "Reconectar" (/restart),
                // que desloguea Y enseguida intenta reconectar -- no había
                // forma de dejar un bot simplemente desconectado. Mismos pasos
                // 1-3 de /restart, pero SIN el paso 5 (no vuelve a llamar a
                // connectToWhatsApp).
                {
                    const existingSock = activeSessions.get(instanceId);
                    if (existingSock) {
                        try { existingSock.logout(); } catch (_) {}
                        try { existingSock.end?.(); } catch (_) {}
                        activeSessions.delete(instanceId);
                    }
                    const { clearAdapterCache: clearCache } = require('./adapterFactory');
                    clearCache(instanceId);
                    if (isSupabaseEnabled) {
                        const authStore = await useSupabaseAuthState(instanceId, supabase);
                        if (authStore.clearState) await authStore.clearState();
                    } else {
                        const sessionPath = `${sessionsDir}/${instanceId}`;
                        if (fs.existsSync(sessionPath)) fs.rmSync(sessionPath, { recursive: true, force: true });
                    }
                    connectionStates.delete(instanceId);
                    reconnectAttempts.set(instanceId, 0);
                    await updateSessionStatus(instanceId, 'disconnected', { qr_code: null });
                    logBotEvent(instanceId, 'system', 'Bot desconectado manualmente (sin reconexión automática)');
                }
                break;
            default:
                return res.status(400).json({ error: 'Invalid action' });
        }

        return res.json({ success: true, action, instance_id: instanceId });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// Support/messaging routes (test-sync SRE trigger, support-chat,
// messages/send) — extracted to routes/saas/messagingRoutes.js (refactor:
// task #35, no behavior change; same relative paths as before).
router.use(require('../routes/saas/messagingRoutes'));

// POST /instance/:instanceId/pause, GET /health, GET /status,
// GET /status/:instanceId, POST /status/:instanceId/sync — extracted to
// routes/saas/connectionRoutes.js (mounted above), no behavior change.

// NOTE: GET /bots lives in routes/leadsAndBroadcast.js, mounted before
// this router in index.js — that's the version that actually handles
// this request. See git history for the dead alias that used to sit
// here (it returned a different shape — {success, sessions,
// active_sessions} with live in-memory `paused` state — flagged
// separately as a possible pre-existing feature gap, not fixed here).

// RAG/knowledge, usage/analytics, and SuperAdmin oversight (clients list +
// bot-details) routes — extracted to routes/saas/knowledgeRoutes.js,
// routes/saas/analyticsRoutes.js and routes/saas/superadminRoutes.js
// (refactor: task #35, no behavior change; same relative paths as before).
// POST /superadmin/bot-action stays below, in whatsappSaas.js — it calls
// into connectToWhatsApp/clearSessionRuntime/safeDeletePersistentSession/
// purgeBotData, which aren't extracted/exported yet.
router.use(require('../routes/saas/knowledgeRoutes'));
router.use(require('../routes/saas/analyticsRoutes'));
router.use(require('../routes/saas/superadminRoutes'));

// --- SUPERADMIN: Bot Actions (reconnect, disconnect, delete) ---
router.post('/superadmin/bot-action', async (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') return res.status(403).json({ error: 'Acceso Denegado' });
    const { instanceId, action } = req.body;
    if (!instanceId || !action) return res.status(400).json({ error: 'instanceId y action son requeridos' });

    try {
        if (action === 'reconnect') {
            const config = clientConfigs.get(instanceId);
            if (!config) return res.status(404).json({ error: 'Configuración del bot no encontrada. Reconecta desde el dashboard del cliente.' });
            logBotEvent(instanceId, 'info', 'Reconexión forzada por SuperAdmin');
            reconnectAttempts.set(instanceId, 0);
            connectToWhatsApp(instanceId, config, null).catch(e => {
                logBotEvent(instanceId, 'error', `Fallo reconexión forzada: ${e.message}`);
            });
            return res.json({ success: true, message: `Reconexión iniciada para ${instanceId}` });
        }

        if (action === 'disconnect') {
            const sock = activeSessions.get(instanceId);
            if (sock) {
                await sock.logout().catch(() => null);
                sock.end();
            }
            logBotEvent(instanceId, 'warn', 'Desconexión forzada por SuperAdmin');
            clearSessionRuntime(instanceId);
            updateSessionStatus(instanceId, 'disconnected', { companyName: clientConfigs.get(instanceId)?.companyName }).catch(() => null);
            return res.json({ success: true, message: `Bot ${instanceId} desconectado.` });
        }

        if (action === 'delete') {
            const sock = activeSessions.get(instanceId);
            if (sock) {
                await sock.logout().catch(() => null);
                sock.end();
            }
            logBotEvent(instanceId, 'error', 'Bot ELIMINADO por SuperAdmin');
            clearSessionRuntime(instanceId);
            sessionStatus.delete(instanceId);
            clientConfigs.delete(instanceId);
            botEventLogs.delete(instanceId);
            botAiUsage.delete(instanceId);
            await safeDeletePersistentSession(instanceId);
            await purgeBotData(instanceId);
            // Eliminar también el registro de la tabla core 'bots' — 
            // sin esto queda huérfano y reaparece en listados
            try {
                const db = supabaseAdmin || supabase;
                await db.from('bots').delete().eq('id', instanceId);
                console.log(`[SuperAdmin] ✅ Bot row eliminado de tabla bots: ${instanceId}`);
            } catch (e) {
                console.warn(`[SuperAdmin] No se pudo eliminar de tabla bots (no crítico):`, e.message);
            }
            // Delete session folder
            const sessionPath = `${sessionsDir}/${instanceId}`;
            if (fs.existsSync(sessionPath)) fs.rmSync(sessionPath, { recursive: true, force: true });
            return res.json({ success: true, message: `Bot ${instanceId} eliminado permanentemente.` });
        }

        return res.status(400).json({ error: `Acción '${action}' no reconocida. Use: reconnect, disconnect, delete` });
    } catch (err) {
        console.error(`❌ SuperAdmin bot-action error:`, err.message);
        return res.status(500).json({ error: err.message });
    }
});

// Prompt Wizard routes (AI generation, copilot, QA, version history) —
// extracted to routes/saas/promptWizardRoutes.js (refactor: task #35, no
// behavior change; same relative paths as before).
router.use(require('../routes/saas/promptWizardRoutes'));

// Campaign/broadcast routes (preflight, mass send, status polling) —
// extracted to routes/saas/campaignRoutes.js (refactor: task #35, no
// behavior change; same relative paths as before). NOTE: preserves a
// pre-existing latent bug where /broadcast/preflight's media-URL checks
// reference `axios` without ever requiring it (ReferenceError swallowed by
// try/catch) — see comment at the top of that file, not fixed here.
router.use(require('../routes/saas/campaignRoutes'));

const restoreSessions = async () => {
    console.log('🔄 [RECOVERY] Iniciando recuperación de sesiones...');

    try {
        // 1. Hidratar estados básicos
        await hydrateSessionStatus();

        if (!isSupabaseEnabled) {
            console.log('ℹ️ Omitiendo recuperación automática (Supabase no habilitado).');
            return;
        }

        // 2. Hydrate AI usage from Supabase (restore stats after restart)
        try {
            const { data: aiData } = await supabase.from('bot_ai_usage').select('*');
            for (const row of aiData || []) {
                botAiUsage.set(row.instance_id, {
                    gemini: { count: row.gemini_count || 0, tokens: row.gemini_tokens || 0 },
                    openai: { count: row.openai_count || 0, tokens: row.openai_tokens || 0 },
                    deepseek: { count: row.deepseek_count || 0, tokens: row.deepseek_tokens || 0 },
                    total_messages: row.total_messages || 0
                });
            }
            console.log(`📊 [RECOVERY] AI usage hidratado: ${(aiData || []).length} bots.`);
        } catch (e) {
            console.warn('⚠️ [RECOVERY] No se pudo hidratar AI usage:', e.message);
        }

        // 3. Buscar TODAS las sesiones que deberían estar activas
        //    (online + cualquier sesión reciente que pudo quedar disconnected por un deploy)
        const { data: sessions, error } = await supabase
            .from(sessionsTable)
            .select('*')
            .in('status', ['online', 'connecting', 'disconnected'])
            .order('updated_at', { ascending: false });

        if (error) {
            console.warn('⚠️ [RECOVERY] No se pudieron buscar sesiones:', error.message);
            return;
        }

        // Filter: only restore sessions updated in last 24 hours (skip truly dead ones)
        const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const recentSessions = (sessions || []).filter(s => s.updated_at > cutoff);

        // 1 oct 2026: ruteo real por worker (ver plan en
        // elegant-pondering-babbage.md, CLAUDE.md sección 99) -- antes esta
        // función restauraba TODAS las sesiones de TODOS los tenants, sin
        // mirar si este proceso es el worker asignado. workerOwnership.js
        // es fail-open (100% retrocompatible) hasta que el dueño setee
        // WORKER_ID a mano en Render, así que este filtro no cambia nada en
        // producción hasta ese momento.
        const { isResponsibleForTenant } = require('./whatsapp/workerOwnership');
        const ownershipChecks = await Promise.all(recentSessions.map(s => isResponsibleForTenant(s.tenant_id)));
        const restoreable = recentSessions.filter((_, i) => ownershipChecks[i]);
        const skippedForOtherWorker = recentSessions.length - restoreable.length;
        if (skippedForOtherWorker > 0) {
            console.log(`🧭 [RECOVERY] ${skippedForOtherWorker} sesión(es) salteadas -- pertenecen a tenants asignados a otro worker.`);
        }

        // 10 sep 2026: ANTES había acá un bloque que "deduplicaba" quedándose
        // solo con la sesión más reciente POR TENANT y BORRABA PERMANENTEMENTE
        // (stopAndCleanupInstance -> purgeBotData, incluye messages/leads/
        // document_chunks/bot_events) cualquier otra sesión del mismo tenant,
        // asumiendo que un tenant solo podía tener 1 sesión activa. Eso es
        // falso desde hace mucho -- un tenant real puede tener varios canales
        // conectados a la vez (WhatsApp + Instagram + Facebook, todos
        // legítimos) y varios bots (sección "LÍMITE DE CANTIDAD DE BOTS POR
        // PLAN"). Confirmado en producción real: un reinicio del proceso
        // (cualquier deploy) borró en silencio, sin ninguna acción humana ni
        // de SuperAdmin, la sesión de WhatsApp Y la de Instagram del tenant
        // Dueño -- sobrevivió solo la de Facebook por ser la más reciente.
        // Mismo patrón de bug ya encontrado y sacado una vez del endpoint
        // POST /connect (commit del mismo origen, 17 mayo) -- esta copia en
        // restoreSessions() nunca se tocó. No hay ningún dedupe acá: cada
        // sesión real encontrada se intenta restaurar, sin borrar nada.
        console.log(`📡 [RECOVERY] Encontradas ${restoreable.length} sesiones para restaurar (de ${(sessions || []).length} candidatas, filtradas a las últimas 24h).`);

        // 4. Concurrency-controlled reconnections (Max 5 concurrent)
        const CONCURRENCY_LIMIT = 5;
        let completedCount = 0;
        let restoredCount = 0;

        for (let i = 0; i < restoreable.length; i += CONCURRENCY_LIMIT) {
            const chunk = restoreable.slice(i, i + CONCURRENCY_LIMIT);

            await Promise.all(chunk.map(async (session, index) => {
                const instanceId = session.instance_id;
                console.log(`✅ [RECOVERY] Restaurando bot ${i + index + 1}/${restoreable.length}: ${session.company_name} (${instanceId})`);
                logBotEvent(instanceId, 'connection', `Auto-restore after server restart`);

                const config = {
                    companyName: session.company_name,
                    tenantId: session.tenant_id,
                    ownerEmail: session.owner_email,
                    provider: session.provider || 'baileys',
                    customPrompt: session.custom_prompt || null,
                    voice: session.voice || 'onyx',
                    voiceEnabled: session.voice_enabled === true || session.voice_enabled === 'true',
                    targetLanguage: session.target_language || 'es'
                };

                try {
                    // Use unified connection engine
                    await startBotInstance(instanceId, config);
                    restoredCount++;
                } catch (e) {
                    console.error(`❌ [RECOVERY] Falló restauración de ${instanceId}:`, e.message);
                    logBotEvent(instanceId, 'error', `Auto-restore failed: ${e.message}`);
                } finally {
                    completedCount++;
                }
            }));

            // Add a small 2-second delay between chunks to let connections settle
            if (i + CONCURRENCY_LIMIT < restoreable.length) {
                await new Promise(resolve => setTimeout(resolve, 2000));
            }
        }

        if (restoreable.length > 0) {
            console.log(`⏱️ [RECOVERY] Restauración completada: ${completedCount}/${restoreable.length} bots procesados.`);
        }

        // 4 agosto 2026: rastro real de esta corrida -- ver
        // sql/33_PROCESS_ROLE_BOOT_AUDIT.sql. Sin esto, no había forma de
        // confirmar desde afuera si restoreSessions() efectivamente corrió
        // y cuántas sesiones encontró -- solo quedaba en logs de Render, no
        // consultables desde acá.
        if (isSupabaseEnabled) {
            supabase.from('session_restore_log').insert({
                hostname: require('os').hostname(),
                process_role: (process.env.PROCESS_ROLE || 'primary').toLowerCase(),
                sessions_found: restoreable.length,
                sessions_restored: restoredCount
            }).then(({ error }) => {
                if (error) console.warn('⚠️ [RECOVERY] No se pudo registrar session_restore_log:', error.message);
            }).catch(() => {});
        }
    } catch (err) {
        console.error('❌ [RECOVERY] Error crítico en restauración:', err.message);
        if (isSupabaseEnabled) {
            supabase.from('session_restore_log').insert({
                hostname: require('os').hostname(),
                process_role: (process.env.PROCESS_ROLE || 'primary').toLowerCase(),
                error: err.message
            }).then(() => {}).catch(() => {});
        }
    }
};

module.exports = {
    router,
    restoreSessions,
    setSocket,
    logBotEvent,
    updateSessionStatus,
    trackEvent,
    __intentUtils: {
        normalizeIntentText,
        hasIntentTerm,
        classifyInboundIntent,
        SALES_INTENT_TERMS,
        SUPPORT_INTENT_TERMS
    }
};

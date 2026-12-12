/**
 * messageRouter.js
 * Enrutador central para mensajes multiplataforma.
 * Recibe los mensajes estandarizados de los distintos conectores (WhatsApp, FB, IG, Web, TikTok)
 * y los envía al bot/motor conversacional, luego distribuye la respuesta al conector adecuado.
 */
const { logError, logInfo } = require('../utils/logger');
// Importamos el motor de IA principal
const alexBrain = require('./alexBrain.js');
const { processLeadAsync } = require('./leadProcessor.js');
const { supabase, isSupabaseEnabled } = require('./supabaseClient');
const { loadInstanceConfig } = require('./instanceLoader');
const { getAdapterByInstanceId } = require('./adapterFactory');
const { trackEvent } = require('./observability');
const crypto = require('crypto');
const operationalState = require('./operationalState');
const conversationStateService = require('./conversationStateService');
const optOutService = require('./optOutService');

const detectUserLanguage = (text = '') => {
    const sample = String(text || '').trim();
    if (!sample) return 'es';
    if (/[¿¡]|(?:\b(hola|gracias|por favor|necesito|quiero|ayuda|precio|campaña)\b)/i.test(sample)) return 'es';
    return 'en';
};

const handleIncomingMessage = async (standardizedMessage) => {
    const instanceId = standardizedMessage.metadata?.instanceId;
    if (instanceId && operationalState.isPaused(instanceId)) {
        logInfo(`[MessageRouter] Instance ${instanceId} is PAUSED. Skipping message.`);
        return;
    }

    const start = Date.now();
    try {
        logInfo(`[MessageRouter] Mensaje recibido de la plataforma: ${standardizedMessage.platform}`);
        
        const aiResult = await processMessageWithAI(standardizedMessage);
        if (!aiResult || !aiResult.text) {
            logInfo(`[MessageRouter] Bot response is empty (manual pause or opt-out skipped). Skipping platform routing.`);
            return;
        }

        await routeResponseToPlatform(standardizedMessage.platform, standardizedMessage.senderId, aiResult.text, standardizedMessage.metadata, aiResult.quotePdfBuffer);

        trackEvent({
            event_id: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            instance_id: instanceId || 'unknown',
            channel: standardizedMessage.platform,
            direction: 'outbound',
            message_id: standardizedMessage.metadata?.messageId || Date.now().toString(),
            status: 'success',
            latency_ms: Date.now() - start
        });

    } catch (error) {
        logError('[MessageRouter] Error procesando mensaje centralizado', error);

        trackEvent({
            event_id: crypto.randomUUID(),
            timestamp: new Date().toISOString(),
            instance_id: instanceId || 'unknown',
            channel: standardizedMessage.platform,
            direction: 'outbound',
            message_id: standardizedMessage.metadata?.messageId || Date.now().toString(),
            status: 'error',
            latency_ms: Date.now() - start,
            error_message: error.message || 'Error genérico router'
        });
    }
};

const processMessageWithAI = async (msg) => {
    const metadataTenantId = msg.metadata?.tenantId || 'global-tenant';
    const instanceId = msg.metadata?.instanceId || msg.metadata?.instance_id || msg.metadata?.botId || `multi_${msg.platform}_${msg.metadata?.pageId || msg.senderId}`;
    const userLang = detectUserLanguage(msg.text);

    // Load dynamic configuration (includes Sales Engine, Constitution, Demo Mode)
    const instanceConfig = await loadInstanceConfig(instanceId, metadataTenantId) || {};
    const tenantId = instanceConfig?.tenantId || metadataTenantId;

    const botConfig = {
        bot_name: instanceConfig?.personality?.botName || 'ALEX IO',
        companyName: instanceConfig?.companyName || 'tu empresa',
        customPrompt: instanceConfig?.personality?.systemPrompt || '',
        personality: instanceConfig?.personality || { botName: 'ALEX IO' },
        tenantId,
        instanceId: instanceId,
        maxWords: 60,
        maxMessages: 15
    };

    const logToDB = (direction, content) => {
        if (!isSupabaseEnabled || (msg.platform === 'whatsapp' && direction === 'INBOUND')) return;
        if (['discord', 'web', 'tiktok', 'messenger', 'instagram'].includes(msg.platform) || msg.platform.includes('baileys')) {
            (async () => {
                const ipInfo = msg.metadata?.ip ? `[IP: ${msg.metadata.ip}] ` : '';
                try {
                    // 20 agosto 2026 (Tarea #190): guardamos el mid real de
                    // Messenger/Instagram solo en el INBOUND -- es lo único
                    // que necesita handleMessageDeletion() (webhooks-multi.js)
                    // para encontrar y borrar la copia guardada cuando el
                    // usuario elimina su propio mensaje.
                    const platformMessageId = (direction === 'INBOUND' && ['messenger', 'instagram'].includes(msg.platform) && msg.metadata?.messageId)
                        ? { platform_message_id: msg.metadata.messageId }
                        : {};
                    let payload = {
                        instance_id: instanceId,
                        tenant_id: tenantId,
                        remote_jid: msg.senderId,
                        direction: direction,
                        message_type: 'text',
                        content: `[${msg.platform}] ${ipInfo}` + content,
                        ...platformMessageId
                    };
                    let { error } = await supabase.from('messages').insert(payload);
                    // Mismo patrón de retiro-de-columna-faltante ya usado en
                    // leadsAndBroadcast.js (PUT /bots/:id) -- si la migración
                    // 40 todavía no corrió en Supabase, no se debe romper el
                    // logueo entero de mensajes de Messenger/Instagram por un
                    // campo opcional nuevo; se reintenta una vez sin él.
                    if (error && /platform_message_id/i.test(error.message || '') && payload.platform_message_id !== undefined) {
                        delete payload.platform_message_id;
                        ({ error } = await supabase.from('messages').insert(payload));
                    }
                    if (error) logError('[MessageRouter] DB log error', error);
                } catch (e) {
                    logError('[MessageRouter] DB log exception', e);
                }
            })();
        }
    };

    // 22 agosto 2026: el fallback viejo (un solo turno, sin memoria real)
    // causaba un loop real reportado en producción -- confirmado con el
    // tenant Dueño por Messenger: cada respuesta del bot ignoraba todo lo
    // ya hablado y volvía a arrancar con el saludo genérico, porque la IA
    // literalmente nunca veía más que el mensaje actual. Mismo bug de
    // fondo ya encontrado y corregido antes en Baileys (sección 25) y
    // Telegram (sección 79) -- nunca se aplicó acá, el pipeline
    // compartido de Messenger/Instagram/Meta Cloud/TikTok. Mismo patrón
    // exacto que telegramWebhook.js: leer los últimos 10 turnos reales de
    // `messages`, invertir, mapear direction->role. Se le saca el prefijo
    // `[plataforma] ` que agrega logToDB() de este mismo archivo -- sin
    // esto la IA vería ese texto repetido en cada línea del historial.
    let history;
    if (msg.history && msg.history.length > 0) {
        history = msg.history; // webchat ya manda su propio historial completo
    } else if (isSupabaseEnabled && instanceId) {
        try {
            const { data: pastMessages } = await supabase
                .from('messages')
                .select('direction, content')
                .eq('instance_id', instanceId)
                .eq('remote_jid', msg.senderId)
                .order('created_at', { ascending: false })
                .limit(10);
            history = (pastMessages || []).reverse().map(m => ({
                role: m.direction === 'OUTBOUND' ? 'assistant' : 'user',
                content: String(m.content || '').replace(/^\[\w+\]\s*(\[IP:[^\]]+\]\s*)?/, '')
            }));
        } catch (e) {
            logError('[MessageRouter] No se pudo cargar historial real, usando turno único', e);
            history = [];
        }
        if (history.length === 0) history = [{ role: 'user', content: msg.text }];
    } else {
        history = [{ role: 'user', content: msg.text }];
    }

    try {
        logToDB('INBOUND', msg.text);

        // "ALEX IO aprende de las respuestas de los clientes" -- mismo hook
        // que whatsappSaas.js (Baileys), para los canales que pasan por acá
        // (WebChat, 360dialog, Meta Cloud, Discord, TikTok). No se tiene el
        // id del mensaje recién logueado (logToDB no lo devuelve, es
        // fire-and-forget) -- se pasa customerMessageId undefined, la FK
        // queda null, no bloquea el análisis del par.
        if (isSupabaseEnabled && tenantId && instanceId) {
            require('./responseFeedbackService').analyzeAndSaveOutcome({
                tenantId, instanceId, remoteJid: msg.senderId,
                customerText: msg.text
            }).catch(() => {});
        }

        // --- Keyword & NLP-based Opt-Out check ---
        const cleanText = String(msg.text || '').trim().toLowerCase();
        const optOutRegex = /^(?:stop|quitar|baja|salir|no enviar mas|borrar|no molestar|no me interesa|remover|unsubscribe)\b/i;
        if (optOutRegex.test(cleanText)) {
            await optOutService.registerOptOut(tenantId, msg.platform, msg.senderId, 'MANUAL_KEYWORD');
            await optOutService.registerNlpOptOut(tenantId, msg.senderId, cleanText);
            const optOutReply = 'Has sido dado de baja de la lista. No recibirás más mensajes promocionales.';
            logToDB('OUTBOUND', optOutReply);
            return { text: optOutReply, quotePdfBuffer: null };
        }

        // --- Human Handoff / Bot Pause check ---
        const isPaused = conversationStateService.isBotPaused(instanceId, msg.senderId);
        if (isPaused) {
            logInfo(`[MessageRouter] Bot is paused for user ${msg.senderId} on instance ${instanceId}. Skipping AI response.`);
            return null;
        }

        // --- Conversational Booking Flow check — SOLO continuidad ---
        // Desde el 13 julio 2026 el agendamiento nuevo lo maneja
        // alexBrain.generateResponse() con function calling real (ver
        // runBookingAgentLoop). Esta máquina de menús ya no se dispara por
        // palabra clave, solo sigue atendiendo sesiones viejas ya en curso.
        try {
            const bookingService = require('./conversationalBookingService');
            const bookingSession = await bookingService.getBookingSession(tenantId, instanceId, msg.senderId);

            if (bookingSession) {
                logInfo(`[MessageRouter] Continuing existing booking session for user ${msg.senderId}.`);
                const bookingReply = await bookingService.handleBookingMessage(tenantId, instanceId, msg.senderId, cleanText, msg.text, bookingSession);
                logToDB('OUTBOUND', bookingReply);
                return { text: bookingReply, quotePdfBuffer: null };
            }
        } catch (bookingErr) {
            logError('[MessageRouter] Error processing conversational booking flow', bookingErr);
        }

        // --- ALEX Inclusive: Accessibility Detection ---
        // 15 julio 2026: este servicio ya estaba wireado en whatsappSaas.js
        // (Baileys), telegramWebhook.js y lineWebhook.js, pero NUNCA acá --
        // así que WebChat, 360dialog, Meta Cloud API y Discord (todos los
        // canales que pasan por messageRouter.js) no tenían detección de
        // accesibilidad, contrario a lo documentado ("ya está integrado a
        // nivel de arquitectura"). Mismo patrón exacto que whatsappSaas.js.
        const inclusiveService = require('./inclusiveProfileService');
        const { detectExplicitAccessibilityIntent, CONFIRMATION_MESSAGES } = require('./accessibilityIntent');

        const explicitProfileType = detectExplicitAccessibilityIntent(msg.text);
        if (explicitProfileType) {
            try {
                await inclusiveService.setManualProfile(msg.senderId, tenantId, explicitProfileType);
            } catch (err) {
                logError('[MessageRouter] [Inclusive] No se pudo fijar el perfil manual', err);
            }
            const confirmationReply = CONFIRMATION_MESSAGES[explicitProfileType];
            logToDB('OUTBOUND', confirmationReply);
            return { text: confirmationReply, quotePdfBuffer: null };
        }

        const accessProfile = await inclusiveService.analyzeAndUpdateProfile({
            userIdentifier: msg.senderId,
            tenantId,
            message: msg.text,
            responseTimeSec: 0,
            previousMessages: history.slice(-5).map(h => h.content || h.text || '')
        }).catch((err) => {
            logError('[MessageRouter] [Inclusive] Detection failed, fallback to standard', err);
            return { profile_type: 'standard' };
        });

        // TIMEOUT GUARD: Render kills requests after 30s. We must respond in under 25s.
        const AI_TIMEOUT_MS = 20000;
        const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('AI_TIMEOUT')), AI_TIMEOUT_MS)
        );

        const aiPromise = alexBrain.generateResponse({
            message: msg.text,
            history: history,
            botConfig: botConfig,
            isAudio: false
        });

        const result = await Promise.race([aiPromise, timeoutPromise]);

        let answer = result.text || 'No pude procesar tu mensaje.';

        // --- ALEX Inclusive: Adapt Response ---
        const adapted = inclusiveService.adaptResponse(answer, accessProfile);
        answer = adapted.quickReplies && adapted.quickReplies.length > 0
            ? adapted.text + '\n\nResponde con:\n' + adapted.quickReplies.map(q => `- ${q}`).join('\n')
            : adapted.text;

        logToDB('OUTBOUND', answer);
        
        const fullHistoryContext = [...history, { role: 'assistant', content: answer }];
        processLeadAsync(tenantId, instanceId, msg.senderId, fullHistoryContext, msg.platform).catch(e => logError('[MessageRouter] Lead process error', e));

        // 30 jul 2026: el Módulo Premium de cotizaciones (alexBrain.js,
        // `[GENERATE_QUOTE_PDF: ...]`) ya generaba el PDF real en
        // result.quotePdfBuffer, pero solo whatsappSaas.js (Baileys) lo
        // revisaba y lo mandaba -- WebChat/360dialog/Meta Cloud/Discord/
        // TikTok (todos los canales que pasan por acá) nunca lo entregaban,
        // aunque la IA lo generara. Se propaga hasta routeResponseToPlatform.
        return { text: answer, quotePdfBuffer: result.quotePdfBuffer || null };
    } catch (e) {
        const isTimeout = e.message === 'AI_TIMEOUT';
        if (isTimeout) {
            logError('[MessageRouter] ⏱️ AI TIMEOUT - respondiendo con safeguard', { instanceId });
        } else {
            logError('[MessageRouter] Error en alexBrain', e);
        }
        const fallback = isTimeout
            ? '¡Hola! Te pido mil disculpas por la demora, justo tuve una microinterrupción de señal. Decime, ¿a qué se dedica tu negocio hoy?'
            : '¡Hola! Disculpame la demora, se me cayó un segundo la señal. Contame, ¿a qué se dedica tu negocio hoy?';
        logToDB('OUTBOUND', fallback);
        return { text: fallback, quotePdfBuffer: null };
    }
};

const routeResponseToPlatform = async (platform, senderId, text, metadata = {}, quotePdfBuffer = null) => {
    const instanceId = metadata?.instanceId;
    logInfo(`[MessageRouter] Routing response to ${platform} for instance ${instanceId}`);

    if (platform === 'baileys') {
        // Baileys sockets are managed in alexbrain/whatsappSaas.js
        logInfo(`[MessageRouter] Baileys session [${instanceId}] assumed managed by Saas service.`);
        return;
    }

    // Saldo prepago de YCloud (decisión 2 del dueño, 12 dic 2026): la
    // respuesta saliente también consume saldo si la wallet de este tenant
    // está habilitada -- no es un no-op para cualquier otro canal/tenant
    // (ver ycloudWalletService.js, resuelve a `true` de inmediato si no
    // aplica).
    if (platform === 'ycloud') {
        const { debitForMessageIfEnabled } = require('./ycloudWalletService');
        const allowed = await debitForMessageIfEnabled(instanceId, 'outbound');
        if (!allowed) {
            logInfo(`[MessageRouter] Sin saldo de wallet YCloud para ${instanceId} -- no se envía la respuesta.`);
            return;
        }
    }

    // Unified logic for all instantiable adapters
    try {
        const adapter = await getAdapterByInstanceId(instanceId);
        if (adapter) {
            await adapter.sendMessage(senderId, text);
            logInfo(`[MessageRouter] Response sent via ${platform} [${instanceId}]`);

            // 30 jul 2026: entregar el PDF de cotización real si alexBrain
            // lo generó -- antes solo whatsappSaas.js (Baileys) lo hacía.
            if (quotePdfBuffer && typeof adapter.sendDocument === 'function') {
                try {
                    await adapter.sendDocument(senderId, quotePdfBuffer, 'Cotizacion.pdf');
                    logInfo(`[MessageRouter] Cotización PDF enviada via ${platform} [${instanceId}]`);
                } catch (docErr) {
                    logError(`[MessageRouter] Error enviando cotización PDF via ${platform} [${instanceId}]:`, docErr.message);
                }
            } else if (quotePdfBuffer) {
                logError(`[MessageRouter] Cotización generada pero el adapter de ${platform} no soporta sendDocument -- no se pudo entregar.`);
            }
        } else {
            throw new Error(`Failed to get adapter for ${platform} / instance ${instanceId}`);
        }
    } catch (e) {
        logError(`[MessageRouter] Error sending via ${platform} [${instanceId}]:`, e.message);
    }
};

const createStandardizedMessage = (platform, senderId, text, metadata = {}) => {
    return {
        platform,
        senderId,
        text,
        metadata,
        timestamp: new Date().toISOString()
    };
};

const processMessageLocally = processMessageWithAI;

module.exports = { 
    handleIncomingMessage, 
    processIncomingMessage: handleIncomingMessage, // Alias de compatibilidad heredado
    createStandardizedMessage, 
    processMessageLocally 
};

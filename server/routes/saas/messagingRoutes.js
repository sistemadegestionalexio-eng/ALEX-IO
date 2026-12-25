// Support/messaging routes (SRE test-sync trigger, internal support chat,
// manual outbound message send), extracted from whatsappSaas.js (refactor:
// task #35, no behavior change — pure cut/paste/rewire). Mounted under
// /api/saas by whatsappSaas.js's composed router, same relative paths as
// before.
const express = require('express');
const router = express.Router();

const alexBrain = require('../../services/alexBrain');
const { MODELS } = require('../../config/aiModels');
const { supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const { activeSessions, clientConfigs } = require('../../services/whatsapp/whatsappRuntimeState');
const { forbidIfNotOwner } = require('../../services/whatsapp/ownershipGuard');

/**
 * Manual trigger for CRM Sync Test (SRE use)
 */
router.post('/test-sync/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    const { processLeadAsync } = require('../../services/leadProcessor');

    if (forbidIfNotOwner(req, res, instanceId)) return;

    try {
        const mockMessageHistory = [
            { role: 'user', content: 'Hola, estoy interesado en comprar el plan Enterprise. Mi nombre es Test User y mi correo es test@example.com' },
            { role: 'assistant', content: '¡Excelente! Tenemos planes increíbles. ¿Te gustaría agendar una demo?' },
            { role: 'user', content: 'Sí, agendemos para mañana.' }
        ];

        // Trigger asynchronous lead processing (IA Extraction + CRM Sync)
        processLeadAsync(req.tenant?.id, instanceId, `TEST_CONTACT_${Date.now()}@s.whatsapp.net`, mockMessageHistory, 'baileys');

        return res.json({
            success: true,
            message: 'Sincronización de prueba iniciada. Revisa tu HubSpot en unos segundos.'
        });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
});

// --- SOPORTE INTEGARDON AI ---
// 18 julio 2026: SUPERADO por POST /api/saas/support/ask (server/routes/saas.js)
// -- ese endpoint es el único que puede escalar a un ticket humano real
// (support_tickets) y notificar por email a los SuperAdmin. Este endpoint
// sigue funcionando (no se borra para no romper nada que dependa de él en
// caliente), pero WebChatWidget.jsx ya NO le apunta -- no cablear nada
// nuevo acá, usar /support/ask.
router.post('/support-chat', async (req, res) => {
    try {
        const { message, history } = req.body;

        // SECURITY FIX: Validar payload
        if (!message || typeof message !== 'string') {
            return res.status(400).json({ error: 'Mensaje requerido y debe ser texto' });
        }
        if (message.length > 4000) {
            return res.status(413).json({ error: 'Mensaje demasiado largo (max 4000 caracteres)' });
        }

        let safeHistory = Array.isArray(history) ? history.slice(-20) : []; // Limitar history a últimos 20

        const tenantId = req.tenant?.id;
        if (!tenantId) {
            return res.status(401).json({ error: 'Autenticación requerida' });
        }

        const systemPrompt = `Eres Alex Support, el asistente virtual interno para los dueños de negocios de ALEX IO SaaS. Tu objetivo fundamental es asistir a los usuarios a la hora de GENERAR UN BOT y EXPLICAR CÓMO ES LA CONFIGURACIÓN. Debes resolver todas sus preguntas sobre canales (Baileys, Meta, 360Dialog), conexión de códigos QR, redacción de prompts personalizados, elección de voces de IA y vinculación con CRM (HubSpot/Copper). Responde de forma breve, experta, didáctica y al grano impulsado por Gemini Flash. Mantén un tono muy paciente y enfocado en que el usuario logre configurar su bot con éxito.`;

        const result = await alexBrain.generateResponse({
            message,
            history: safeHistory,
            botConfig: {
                customPrompt: systemPrompt,
                bot_name: 'Alex Support',
                internalTool: true
            }
        });

        // Guardar logs de soporte interno para análisis de producto
        if (isSupabaseEnabled) {
            const logId = crypto.randomUUID(); // Optional deduplication or grouping id

            await supabase.from('messages').insert([
                {
                    id: logId, // Usar logId como ID o correlation_id. La BD autogenera uuid si no se pasa, pasarlo como id
                    instance_id: 'ALEX_SUPPORT_INTERNAL',
                    tenant_id: tenantId,
                    remote_jid: tenantId, // Map tenant as the remote entity
                    direction: 'INBOUND',
                    message_type: 'support_query',
                    content: message
                },
                {
                    instance_id: 'ALEX_SUPPORT_INTERNAL',
                    tenant_id: tenantId,
                    remote_jid: tenantId,
                    direction: 'OUTBOUND',
                    message_type: 'support_response',
                    content: result.text
                }
            ]).then(({ error }) => {
                if (error) console.warn(`⚠️ Error logging support chat:`, error.message);
            });
        }

        res.json({ success: true, text: result.text });
    } catch (err) {
        console.error('❌ Support Chat Error:', err);
        res.status(500).json({ error: 'Error en el servicio de soporte integrado' });
    }
});

// Se ha eliminado el endpoint legacy /webhook (GET y POST) por razones de seguridad.
// Los webhooks de Meta se manejan en server/routes/webhooks-multi.js
// (metaWebhookRoutes.js, mencionado acá antes, era código muerto y roto
// -- borrado 30 jul 2026, ver index.js).

// --- LIVE CHAT & MANUAL CONTROL ---
router.post('/messages/send', async (req, res) => {
    try {
        const { instanceId, remoteJid, text, targetLang } = req.body;
        if (!instanceId || !remoteJid || !text) return res.status(400).json({ error: 'Faltan parámetros' });

        const adapter = activeSessions.get(instanceId);
        if (!adapter) return res.status(404).json({ error: 'El bot no está en línea' });

        const config = clientConfigs.get(instanceId) || {};
        const tenantId = config.tenantId;

        let textToSend = text;
        let wasTranslated = false;

        // Auto-detect target language from last inbound message and translate
        if (tenantId && global.isSupabaseEnabled) {
            try {
                // 1. Get the last message sent by the user
                const { data: lastMsg } = await supabase
                    .from('messages')
                    .select('content')
                    .eq('instance_id', instanceId)
                    .eq('remote_jid', remoteJid)
                    .eq('direction', 'INBOUND')
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .single();

                if (lastMsg && lastMsg.content) {
                    const axios = require('axios');
                    const { OPENAI_KEY, GEMINI_KEY } = process.env;

                    let prompt = '';
                    if (targetLang && targetLang !== 'es') {
                        prompt = `Eres un traductor en tiempo real para soporte al cliente.
Mensaje del agente (para traducir): "${text}"

Reglas:
1. Traduce el mensaje del agente al idioma correspondiente al código: "${targetLang}".
2. Devuelve SOLO la traducción, sin comillas ni texto adicional.`;
                    } else {
                        prompt = `Eres un traductor en tiempo real para soporte al cliente.
Mensaje del cliente (para detectar idioma destino): "${lastMsg.content}"
Mensaje del agente (para traducir): "${text}"

Reglas:
1. Si el mensaje del cliente y del agente están en el mismo idioma, devuelve el mensaje del agente EXACTAMENTE IGUAL.
2. Si están en distinto idioma, TRADUCE el mensaje del agente al idioma del cliente de forma natural y conversacional.
3. Devuelve SOLO el resultado (la traducción o el texto original), sin comillas ni texto adicional.`;
                    }

                    // Try Gemini first, then fallback to OpenAI on error
                    let aiTranslatedText = null;

                    if (GEMINI_KEY) {
                        try {
                            const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${GEMINI_KEY}`;
                            const payload = {
                                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                                generationConfig: { temperature: 0.1, maxOutputTokens: 800 }
                            };
                            const aiRes = await axios.post(url, payload, { timeout: 4000 });
                            if (aiRes.data.candidates?.[0]?.content?.parts?.[0]?.text) {
                                aiTranslatedText = aiRes.data.candidates[0].content.parts[0].text.trim().replace(/^['"](.*)['"]$/, '$1');
                            }
                        } catch (geminiErr) {
                            console.warn(`⚠️ [Outbound Translate] Gemini falló, intentando OpenAI...`, geminiErr.message);
                        }
                    }

                    // Si no se tradujo con Gemini (no había key o falló), intentamos OpenAI
                    if (!aiTranslatedText && OPENAI_KEY) {
                        // 23 dic 2026: Chat Completions -> Responses API.
                        const aiRes = await axios.post('https://api.openai.com/v1/responses', {
                            model: MODELS.OPENAI_CHAT,
                            input: [{ role: 'user', content: prompt }],
                            temperature: 0.1
                        }, { headers: { Authorization: `Bearer ${OPENAI_KEY}` }, timeout: 4000 });

                        if (aiRes.data.output_text) {
                            aiTranslatedText = aiRes.data.output_text.trim();
                        }
                    }

                    // Si logramos traducirlo y no es el mismo texto
                    if (aiTranslatedText && aiTranslatedText !== text) {
                        textToSend = aiTranslatedText;
                        wasTranslated = true;
                    }
                }
            } catch (aiErr) {
                console.warn(`⚠️ [Outbound Translate] Error auto-traduciendo para ${remoteJid}:`, aiErr.message);
                // Fallback to original text if translation fails
                textToSend = text;
            }
        }

        // Standardized sendMessage call for all platforms (Baileys, Discord, Cloud)
        await adapter.sendMessage(remoteJid, textToSend);

        if (tenantId && global.isSupabaseEnabled) {
            await supabase.from('messages').insert({
                instance_id: instanceId,
                tenant_id: tenantId,
                remote_jid: remoteJid,
                direction: 'OUTBOUND',
                message_type: 'text',
                content: textToSend, // Guardamos lo que realmente se envió
                // Si tienes un campo para el original, podrías guardarlo, por ej:
                // original_content: wasTranslated ? text : null
            });
        }

        // Retornamos también la info de traducción para que el frontend lo sepa
        res.json({ success: true, text: textToSend, original: text, translated: wasTranslated });
    } catch (err) {
        console.error('❌ Error enviando mensaje manual:', err);
        res.status(500).json({ error: 'Error del servidor enviando mensaje' });
    }
});

/**
 * 13 nov 2026 -- "voz de Jarbi": Wolf genera el audio (OpenAI TTS) y lo
 * manda acá en base64; este endpoint solo lo decodifica y lo entrega al
 * adapter real. BaileysAdapter.sendVoiceNote() ya existía (adapterFactory.js,
 * construido contra MP3 de OpenAI, ptt:false a propósito -- "evita los
 * requerimientos estrictos de FFmpeg de Baileys y errores 400 del CDN")
 * pero nunca tenía ningún caller -- este es el primer uso real.
 * Solo Baileys soporta esto hoy (los demás adapters no implementan
 * sendVoiceNote) -- se valida explícito en vez de fallar con un error
 * críptico de "sendVoiceNote is not a function".
 */
router.post('/messages/send-voice', async (req, res) => {
    try {
        const { instanceId, remoteJid, audioBase64 } = req.body;
        if (!instanceId || !remoteJid || !audioBase64) {
            return res.status(400).json({ error: 'Faltan parámetros (instanceId, remoteJid, audioBase64)' });
        }

        const adapter = activeSessions.get(instanceId);
        if (!adapter) return res.status(404).json({ error: 'El bot no está en línea' });
        if (typeof adapter.sendVoiceNote !== 'function') {
            return res.status(400).json({ error: 'Este canal no soporta notas de voz todavía (solo WhatsApp/Baileys)' });
        }

        const buffer = Buffer.from(audioBase64, 'base64');
        await adapter.sendVoiceNote(remoteJid, buffer);

        const config = clientConfigs.get(instanceId) || {};
        const tenantId = config.tenantId;
        if (tenantId && global.isSupabaseEnabled) {
            await supabase.from('messages').insert({
                instance_id: instanceId,
                tenant_id: tenantId,
                remote_jid: remoteJid,
                direction: 'OUTBOUND',
                message_type: 'voice_note',
                content: '[nota de voz]'
            });
        }

        res.json({ success: true });
    } catch (err) {
        console.error('❌ Error enviando nota de voz:', err);
        res.status(500).json({ error: 'Error del servidor enviando la nota de voz' });
    }
});

module.exports = router;

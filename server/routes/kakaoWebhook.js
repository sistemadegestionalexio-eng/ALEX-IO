const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const { processMessageLocally } = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');
const { trackAIUsage } = require('../services/aiCostTracker');
const axios = require('axios');

async function sendKakaoPushMessage(userId, text) {
    if (!process.env.KAKAO_ADMIN_KEY) return;
    await axios.post('https://kapi.kakao.com/v1/api/talk/friends/message/send', {
        receiver_uuids: [userId],
        template_object: {
            object_type: 'text',
            text,
            link: {}
        }
    }, {
        headers: { Authorization: `KakaoAK ${process.env.KAKAO_ADMIN_KEY}` }
    }).catch(err => console.warn('[Kakao] Push message error:', err.message));
}

// POST /: KakaoTalk Skill Callback
// Puede incluir el ID del bot en la URL para enrutamiento multi-tenant.
router.post('/:botId?', async (req, res) => {
    const crypto = require('crypto');
    const received = req.headers['x-kakao-signature'] || '';
    const kakaoSecret = process.env.KAKAO_WEBHOOK_SECRET;
    if (kakaoSecret) {
        // Fail-closed: if secret is configured, signature is MANDATORY
        if (!received) {
            console.warn('[Kakao] Firma ausente — rechazando request');
            return res.sendStatus(403);
        }
        const expected = crypto
            .createHmac('sha256', kakaoSecret)
            .update(JSON.stringify(req.body))
            .digest('hex');
        try {
            const safe = crypto.timingSafeEqual(
                Buffer.from(received.padEnd(expected.length, '0')),
                Buffer.from(expected)
            );
            if (!safe) {
                console.warn('[Kakao] Firma inválida — rechazando');
                return res.sendStatus(403);
            }
        } catch (e) {
            console.warn('[Kakao] Error verificando firma:', e.message);
            return res.sendStatus(403);
        }
    }

    try {
        const body = req.body;
        const botId = req.params.botId;

        // Validar formato de Kakao Skill Payload
        if (!body.userRequest || !body.userRequest.user) {
            return res.status(400).send('Invalid payload');
        }

        const userKey = body.userRequest.user.id;
        const text = body.userRequest.utterance || '';

        // Buscar el bot en Supabase.
        let botQuery = supabase.from('bots').select('tenant_id, id, config, credentials').eq('provider', 'kakao');
        if (botId) {
            botQuery = botQuery.eq('id', botId);
        } else {
            botQuery = botQuery.limit(1);
        }

        const { data: botData, error } = await botQuery.single();

        if (error || !botData) {
            logError(`[KAKAO] Bot no encontrado para webhook.`);
            return res.status(404).json({ version: "2.0", template: { outputs: [{ simpleText: { text: "Bot no configurado" } }] } });
        }

        const tenantId = botData.tenant_id;
        const instanceId = botData.id;

        logInfo(`[KAKAO] Recibido mensaje de ${userKey}: ${text}`);

        // Verificar límites
        const limitCheck = await checkMessageLimit(tenantId);
        if (limitCheck && limitCheck.limitReached) {
            logInfo(`[KAKAO] Límite alcanzado para tenant ${tenantId}`);
            return res.json({ version: "2.0", template: { outputs: [{ simpleText: { text: "Límite de mensajes alcanzado." } }] } });
        }

        // Construir payload
        const normalizedPayload = {
            id: Date.now().toString(),
            timestamp: Date.now(),
            text: text,
            platform: 'kakao',
            senderId: userKey,
            metadata: {
                tenantId: tenantId,
                instanceId: instanceId,
                platform: 'kakao'
            }
        };

        // --- TAREA 4: Kakao Promise.race Hardening ---
        let aiResponseText = '';
        let isTimeout = false;
        
        const aiPromise = processMessageLocally(normalizedPayload).then(reply => {
            // --- TAREA 7: Track AI Cost ---
            trackAIUsage({
                tenantId,
                instanceId,
                provider: 'openai', // Default platform provider
                model: 'gpt-4o-mini',
                tokensIn: Math.ceil(text.length / 4),
                tokensOut: Math.ceil((reply || '').length / 4)
            }).catch(() => {});
            return reply;
        });

        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 4500));

        try {
            aiResponseText = await Promise.race([aiPromise, timeoutPromise]);
        } catch (e) {
            if (e.message === 'TIMEOUT') {
                isTimeout = true;
                logInfo(`[KAKAO] Timeout alcanzado para mensaje de ${userKey}`);
                aiResponseText = 'Estoy procesando tu solicitud, dame un momento... ⏳';

                // Procesar en background y enviar por push
                aiPromise.then((realReply) => {
                    if (realReply) sendKakaoPushMessage(userKey, realReply);
                }).catch(err => logError('[Kakao] Error en background:', err.message));

            } else {
                logError(`[KAKAO] Error procesando mensaje: ${e.message}`);
                aiResponseText = 'Hubo un error procesando tu solicitud.';
            }
        }

        // Registrar en Base de Datos de fondo
        supabase.from('messages').insert({
            tenant_id: tenantId,
            session_id: userKey,
            content: text,
            role: 'user',
            platform: 'kakao',
            metadata: { type: 'skill_request' }
        }).then(() => {
            if (aiResponseText) {
                supabase.from('messages').insert({
                    tenant_id: tenantId,
                    session_id: userKey,
                    content: aiResponseText,
                    role: 'assistant',
                    platform: 'kakao',
                    metadata: { type: 'skill_response' }
                });
            }
        });

        // Responder en el formato exacto que Kakao Skill requiere
        return res.json({
            version: "2.0",
            template: {
                outputs: [
                    {
                        simpleText: {
                            text: aiResponseText || 'Entendido.'
                        }
                    }
                ]
            }
        });

    } catch (e) {
        logError(`[KAKAO Webhook Error] ${e.message}`, e.stack);
        return res.status(500).send('Internal Error');
    }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const { processMessageLocally } = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');

// POST /: KakaoTalk Skill Callback
// Puede incluir el ID del bot en la URL para enrutamiento multi-tenant.
router.post('/:botId?', async (req, res) => {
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

        // Procesar mensaje con Timeout de 4.5 segundos
        let aiResponseText = '';
        try {
            aiResponseText = await Promise.race([
                processMessageLocally(normalizedPayload),
                new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT')), 4500))
            ]);
        } catch (e) {
            if (e.message === 'TIMEOUT') {
                logInfo(`[KAKAO] Timeout alcanzado para mensaje de ${userKey}`);
                aiResponseText = 'Estoy procesando tu solicitud, por favor dame un momento y vuelve a escribirme...';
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

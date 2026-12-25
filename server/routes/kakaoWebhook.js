const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const { processMessageLocally } = require('../services/messageRouter');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { supabase } = require('../services/supabaseClient');
const { trackAIUsage } = require('../services/aiCostTracker');
const { MODELS } = require('../config/aiModels');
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
    // 31 jul 2026 (auditoría STRIDE): antes, sin KAKAO_WEBHOOK_SECRET
    // configurado, la verificación se saltaba por completo (mismo patrón
    // fail-open ya corregido para Telegram/360dialog/MercadoPago/Email).
    if (!kakaoSecret) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[Kakao] KAKAO_WEBHOOK_SECRET no configurado -- rechazando webhook en producción.');
            return res.sendStatus(403);
        }
        console.warn('[Kakao] KAKAO_WEBHOOK_SECRET no configurado -- verificación salteada (solo fuera de producción).');
    } else {
        // Fail-closed: if secret is configured, signature is MANDATORY
        if (!received) {
            console.warn('[Kakao] Firma ausente — rechazando request');
            return res.sendStatus(403);
        }
        // 23 julio 2026: HMAC sobre los bytes CRUDOS (req.rawBody, capturado
        // por el express.json global) -- JSON.stringify(req.body) no reproduce
        // los bytes originales, misma clase de bug que Discord/TikTok/LINE.
        const rawForHmac = req.rawBody
            ? req.rawBody
            : Buffer.from(JSON.stringify(req.body || {}));
        const expected = crypto
            .createHmac('sha256', kakaoSecret)
            .update(rawForHmac)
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

        // 23 julio 2026 (bug real): el lookup original iba a la tabla `bots`
        // con columnas `provider`/`config`/`credentials` que NO existen en la
        // base real (confirmado: `column bots.provider does not exist`) --
        // fallaba SIEMPRE y todo mensaje de Kakao recibía "Bot no
        // configurado". La activación real del canal (POST
        // /channels/kakao/activate) escribe en whatsapp_sessions -- se busca
        // ahí, igual que el resto de los canales.
        let botQuery = supabase
            .from('whatsapp_sessions')
            .select('tenant_id, instance_id')
            .eq('provider', 'kakao')
            .in('status', ['online', 'active']);
        if (botId) {
            botQuery = botQuery.eq('instance_id', botId);
        }
        const { data: botData, error } = await botQuery
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error || !botData) {
            logError(`[KAKAO] Bot no encontrado para webhook.`);
            return res.status(404).json({ version: "2.0", template: { outputs: [{ simpleText: { text: "Bot no configurado" } }] } });
        }

        const tenantId = botData.tenant_id;
        const instanceId = botData.instance_id;

        logInfo(`[KAKAO] Recibido mensaje de ${userKey}: ${text}`);

        // Verificar límites -- checkMessageLimit devuelve {allowed}, no
        // {limitReached} (el chequeo original miraba un campo inexistente y
        // el límite nunca se aplicaba en Kakao).
        const limitCheck = await checkMessageLimit(tenantId, 'kakao');
        if (limitCheck && limitCheck.allowed === false) {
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
        
        // 30 jul 2026: processMessageLocally ahora devuelve
        // {text, quotePdfBuffer} en vez de un string plano -- extraer
        // .text acá para no romper lo que Kakao espera enviar/loguear.
        const aiPromise = processMessageLocally(normalizedPayload).then(aiResult => {
            const reply = aiResult?.text || '';
            // --- TAREA 7: Track AI Cost ---
            // trackAIUsage es fire-and-forget y devuelve undefined (no una
            // Promise) -- el .catch() encadenado original crasheaba.
            try {
                trackAIUsage({
                    tenantId,
                    instanceId,
                    provider: 'openai', // Default platform provider
                    model: MODELS.OPENAI_CHAT,
                    tokensIn: Math.ceil(text.length / 4),
                    tokensOut: Math.ceil(reply.length / 4)
                });
            } catch (e) { /* telemetría, no crítica */ }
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

        // Registrar en Base de Datos de fondo -- con el esquema REAL de
        // messages (instance_id/remote_jid/direction/message_type; las
        // columnas session_id/role del insert original NO existen y el
        // logging fallaba en silencio, mismo bug que la sección 25).
        (async () => {
            const rows = [{
                instance_id: instanceId, tenant_id: tenantId, remote_jid: userKey,
                direction: 'INBOUND', message_type: 'text', content: text, platform: 'kakao'
            }];
            if (aiResponseText) {
                rows.push({
                    instance_id: instanceId, tenant_id: tenantId, remote_jid: userKey,
                    direction: 'OUTBOUND', message_type: 'text', content: aiResponseText, platform: 'kakao'
                });
            }
            const { error: logErr } = await supabase.from('messages').insert(rows);
            if (logErr) logError('[KAKAO] Error logueando mensajes:', logErr.message);
        })().catch(e => logError('[KAKAO] Error logueando mensajes:', e.message));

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

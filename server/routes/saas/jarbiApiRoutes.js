/**
 * server/routes/saas/jarbiApiRoutes.js
 *
 * 14 nov 2026: API propia de Jarbi, para canales que NO son el WhatsApp de
 * un bot de cliente (la app Android/iPhone, por ahora). No pasa por
 * isOwnerAdminMessage() ni por ningún matching de JID/LID -- ese canal ya
 * sabe por construcción que quien le escribe es el dueño (API key propia,
 * no pública), no hace falta identificarlo de nuevo.
 *
 * Montada SIN authenticateTenant (ese middleware es para el login de
 * sesión del dashboard, esto es una API key aparte) -- ver index.js.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { getJarbiReply, generateJarbiVoice, applyVoiceEqualizer, JARBI_VOICE_REPLIES_ENABLED } = require('../../services/whatsapp/ownerAssistantService');

function isValidApiKey(providedKey) {
    const realKey = (process.env.JARBI_API_KEY || '').trim();
    if (!realKey || !providedKey) return false;
    const a = Buffer.from(providedKey);
    const b = Buffer.from(realKey);
    // timingSafeEqual exige buffers del mismo largo -- si difieren, ya es
    // una key incorrecta, no hace falta (ni se puede) comparar en tiempo
    // constante contra algo de otro tamaño.
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

router.post('/message', async (req, res) => {
    const authHeader = req.headers.authorization || '';
    const providedKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!isValidApiKey(providedKey)) {
        return res.status(401).json({ error: 'API key inválida o faltante.' });
    }

    const text = String(req.body?.text || '').trim();
    // 14 nov 2026: la app (Expo, armada por Manus) manda solo {text} -- es
    // una app de un solo dueño, no tiene sentido que tenga que saber o
    // escribir un tenantId. Si no viene en el body, usa el default por env
    // var (un solo tenant real hoy, el del dueño) en vez de exigirlo.
    const tenantId = String(req.body?.tenantId || process.env.JARBI_DEFAULT_TENANT_ID || '').trim();
    const companyName = req.body?.companyName ? String(req.body.companyName) : undefined;
    if (!text) return res.status(400).json({ error: 'Falta "text".' });
    if (!tenantId) return res.status(400).json({ error: 'Falta "tenantId".' });

    try {
        // conversationKey propio (no es un JID real) -- separa las
        // aprobaciones pendientes de Wolf de este canal de las del canal
        // de WhatsApp, aunque sea el mismo tenant.
        const conversationKey = `jarbi-api:${tenantId}`;
        const reply = await getJarbiReply(tenantId, conversationKey, text, companyName, `${conversationKey}:${Date.now()}`);

        let audioBase64 = null;
        if (JARBI_VOICE_REPLIES_ENABLED) {
            try {
                let audioBuffer = await generateJarbiVoice(reply);
                if (audioBuffer) {
                    audioBuffer = await applyVoiceEqualizer(audioBuffer);
                    audioBase64 = audioBuffer.toString('base64');
                }
            } catch (err) {
                console.warn('⚠️ [JarbiApi] No se pudo generar audio (se manda solo texto):', err.message);
            }
        }

        return res.json({ reply, audioBase64 });
    } catch (err) {
        console.error('❌ [JarbiApi] Error en /message:', err.message);
        return res.status(500).json({ error: 'No se pudo procesar el mensaje.' });
    }
});

module.exports = router;

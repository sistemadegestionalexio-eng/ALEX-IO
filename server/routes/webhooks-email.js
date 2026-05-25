const express = require('express');
const router = express.Router();
const {
    resolveTenantFromEmail,
    resolveInstanceForTenant,
    sendEmailReply,
    saveEmailMessage
} = require('../services/emailChannel');
const alexBrain = require('../services/alexBrain');

// GET — verificación de Resend (no requerida pero útil)
router.get('/email', (req, res) => {
    res.json({ status: 'Email webhook active', domain: process.env.EMAIL_DOMAIN });
});

// POST — Resend manda aquí cada email entrante
router.post('/email', express.json(), async (req, res) => {
    // Responder 200 inmediatamente para evitar reintentos de Resend
    res.status(200).json({ received: true });

    try {
        const payload = req.body;

        // Resend Inbound payload structure:
        // { from, to, subject, text, html, headers, attachments }
        const fromEmail = payload.from || '';
        const toEmail   = Array.isArray(payload.to) ? payload.to[0] : (payload.to || '');
        const subject   = payload.subject || '(sin asunto)';
        const bodyText  = payload.text || payload.html?.replace(/<[^>]+>/g, '') || '';

        console.log(`[EMAIL] 📩 Entrante: ${fromEmail} → ${toEmail} | ${subject}`);

        if (!fromEmail || !toEmail || !bodyText.trim()) {
            console.warn('[EMAIL] Payload incompleto, ignorando');
            return;
        }

        // 1. Resolver tenant desde el email destino
        const tenant = await resolveTenantFromEmail(toEmail);
        if (!tenant) {
            console.warn(`[EMAIL] No se encontró tenant para: ${toEmail}`);
            return;
        }

        // 2. Resolver instancia activa del bot
        const session = await resolveInstanceForTenant(tenant.id);
        if (!session) {
            console.warn(`[EMAIL] No hay bot activo para tenant: ${tenant.id}`);
            return;
        }

        // 3. Guardar email entrante en messages
        await saveEmailMessage({
            tenantId:   tenant.id,
            instanceId: session.instance_id,
            fromEmail,
            toEmail,
            subject,
            content:    bodyText,
            direction:  'INBOUND'
        });

        // 4. Generar respuesta con alexBrain
        const aiResult = await alexBrain.generateResponse({
            message:   bodyText,
            history:   [], // TODO: cargar historial de emails anteriores
            botConfig: {
                companyName:  tenant.company_name || 'ALEX IO',
                customPrompt: session.custom_prompt || '',
                tenantId:     tenant.id,
                instanceId:   session.instance_id,
                channel:      'email'
            },
            isAudio: false
        });

        const replyText = aiResult?.text || 'Gracias por tu mensaje. Te responderemos a la brevedad.';

        // 5. Enviar reply por email
        const sendResult = await sendEmailReply({
            to:       fromEmail,
            subject,
            text:     replyText,
            html:     `<div style="font-family:sans-serif;max-width:600px">${replyText.replace(/\n/g, '<br>')}</div>`,
            fromName: tenant.company_name || 'ALEX IO',
            tenantId: tenant.id
        });

        // 6. Guardar respuesta en messages
        if (sendResult.success) {
            await saveEmailMessage({
                tenantId:   tenant.id,
                instanceId: session.instance_id,
                fromEmail:  toEmail,
                toEmail:    fromEmail,
                subject,
                content:    replyText,
                direction:  'OUTBOUND'
            });
        }

        console.log(`[EMAIL] ✅ Procesado: ${fromEmail} → respuesta enviada`);

    } catch (err) {
        console.error('[EMAIL] ❌ Error procesando email entrante:', err.message);
    }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const {
    resolveTenantFromEmail,
    resolveInstanceForTenant,
    sendEmailReply,
    saveEmailMessage
} = require('../services/emailChannel');
const alexBrain = require('../services/alexBrain');
const { isChannelAllowedForPlan } = require('../utils/planChannelGate');

// GET — verificación de Resend (no requerida pero útil)
router.get('/email', (req, res) => {
    res.json({ status: 'Email webhook active', domain: process.env.EMAIL_DOMAIN });
});

// POST — Resend manda aquí cada email entrante
router.post('/email', async (req, res) => {
    // Responder 200 inmediatamente para evitar reintentos de Resend
    res.status(200).json({ received: true });

    try {
        const payload = req.body.data || req.body;

        // Resend Inbound payload structure:
        // { from, to, subject, text, html, headers, attachments }
        
        if (process.env.NODE_ENV !== 'production') {
            console.log('[EMAIL DEBUG] payload keys:', Object.keys(payload));
            console.log('[EMAIL DEBUG] payload.text:', payload.text?.slice ? payload.text.slice(0,100) : payload.text);
            console.log('[EMAIL DEBUG] payload.plain_text:', payload.plain_text?.slice ? payload.plain_text.slice(0,100) : payload.plain_text);
            console.log('[EMAIL DEBUG] payload.body:', payload.body?.slice ? payload.body.slice(0,100) : payload.body);
            console.log('[EMAIL DEBUG] payload.html present:', !!payload.html);
        }
        const fromEmail = payload.from || '';
        const toEmail   = Array.isArray(payload.to) ? payload.to[0] : (payload.to || '');
        const subject   = payload.subject || '(sin asunto)';
        const bodyText = payload.text 
            || payload.plain_text
            || payload.body 
            || (payload.html && typeof payload.html === 'string' ? payload.html.replace(/<[^>]+>/g, '') : '')
            || payload.data?.text
            || payload.data?.plain_text
            || subject; // usar el asunto como mensaje si no hay body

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

        // 1.5 El canal Email requiere plan PRO o superior (escalera de
        // conectores, 18 julio 2026) -- un webhook no tiene a quién
        // devolverle un error, así que simplemente se ignora el email.
        if (!isChannelAllowedForPlan('email', tenant.plan)) {
            console.warn(`[EMAIL] Tenant ${tenant.id} no tiene el plan para el canal Email, ignorando`);
            return;
        }

        // 2. Resolver instancia activa del bot
        const session = await resolveInstanceForTenant(tenant.id);
        if (!session) {
            console.warn(`[EMAIL] No hay bot activo para tenant: ${tenant.id}`);
            return;
        }

        // 2.5 Obtener configuración del bot (para sacar el nombre real "LORENA")
        // BUG encontrado el 13 julio 2026 (mismo que instanceLoader.js): acá
        // se pedían `company_name` y `system_prompt` de bot_configs, ninguna
        // de las dos existe en esa tabla (`company_name` vive en
        // whatsapp_sessions, el prompt real es `custom_prompt`) -- Postgrest
        // rechaza el select entero si una columna pedida no existe, así que
        // esto fallaba siempre y caía en los fallbacks silenciosamente.
        const { supabaseAdmin } = require('../services/supabaseClient');
        const { data: botConfigData } = await supabaseAdmin
            .from('bot_configs')
            .select('bot_name, custom_prompt')
            .eq('tenant_id', tenant.id)
            .maybeSingle();

        const { data: botRecord } = await supabaseAdmin
            .from('bots')
            .select('name, prompt')
            .eq('tenant_id', tenant.id)
            .maybeSingle();

        const finalBotName = botConfigData?.bot_name || botRecord?.name || 'ALEX';
        const finalCompanyName = tenant.company_name || 'tu empresa';
        const finalPrompt = botConfigData?.custom_prompt || botRecord?.prompt || session.custom_prompt || '';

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

        // 3.5 Cargar historial de emails anteriores
        let history = [];
        const { data: dbHistory, error: err } = await supabaseAdmin
            .from('messages')
            .select('content, direction')
            .eq('instance_id', session.instance_id)
            .eq('remote_jid', fromEmail)
            .order('created_at', { ascending: false })
            .limit(10);
            
        if (!err && dbHistory) {
            history = dbHistory.reverse().map(row => ({
                role: row.direction === 'INBOUND' ? 'user' : 'assistant',
                content: row.content
            }));
        }

        // Add current message to history so the AI has context
        history.push({ role: 'user', content: bodyText });

        // 4. Generar respuesta con alexBrain
        const aiResult = await alexBrain.generateResponse({
            message:   bodyText,
            history:   history,
            botConfig: {
                bot_name:     finalBotName,
                companyName:  finalCompanyName,
                customPrompt: finalPrompt,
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
            fromName: finalBotName,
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

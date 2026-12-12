const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const {
    resolveTenantFromEmail,
    resolveInstanceForTenant,
    sendEmailReply,
    saveEmailMessage,
    fetchReceivedEmail
} = require('../services/emailChannel');
const alexBrain = require('../services/alexBrain');
const { isChannelAllowedForPlan } = require('../utils/planChannelGate');

// EM1 (12 dic 2026): mismo patrón que checkWebchatRateLimit en
// webhooks-multi.js -- cada email entrante dispara una llamada real a la
// Receiving API de Resend, una llamada real a alexBrain (costo de IA) y un
// envío real de reply (costo de envío + riesgo de reputación del dominio),
// sin ningún límite. req.ip acá siempre es la infraestructura de Resend,
// no el remitente real, así que la clave es tenantId+fromEmail (el "quién"
// identificable en este canal) en vez de IP.
const emailRateLimits = new Map();
const EMAIL_RATE_LIMIT_WINDOW_MS = 60000; // 1 minuto
const EMAIL_RATE_LIMIT_MAX = 10; // 10 emails/minuto por remitente+tenant

setInterval(() => {
    const cutoff = Date.now() - EMAIL_RATE_LIMIT_WINDOW_MS;
    for (const [key, bucket] of emailRateLimits) {
        if (bucket.windowStart < cutoff) emailRateLimits.delete(key);
    }
}, 30_000).unref();

function checkEmailRateLimit(tenantId, fromEmail) {
    const key = `${tenantId || 'anon'}:${(fromEmail || '').toLowerCase()}`;
    const now = Date.now();
    const bucket = emailRateLimits.get(key) || { count: 0, windowStart: now };
    if (now - bucket.windowStart > EMAIL_RATE_LIMIT_WINDOW_MS) {
        bucket.count = 0;
        bucket.windowStart = now;
    }
    bucket.count++;
    emailRateLimits.set(key, bucket);
    return bucket.count <= EMAIL_RATE_LIMIT_MAX;
}

// 19 julio 2026: esta ruta no verificaba NINGUNA firma/secreto -- el
// tenant se resolvía solo por el campo `to` del email entrante (100%
// controlado por quien manda el mail), así que cualquiera que
// supiera/adivinara la dirección de bot de un tenant podía impersonar el
// canal de email completo: mandar un email falso, que se guarda en
// `messages`, la IA lo procesa, y responde a la dirección que el
// atacante elija. Resend firma sus webhooks con Svix (mismo esquema que
// usan Clerk y otros -- `svix-id`/`svix-timestamp`/`svix-signature`,
// secreto `whsec_...`, HMAC-SHA256 sobre `id.timestamp.body`). Se
// implementa acá en vez de agregar el paquete `svix` (ya viene como
// dependencia transitiva de `resend`, pero depender de eso sin
// declararlo es frágil) -- mismo criterio que el resto de los webhooks
// de este proyecto (Telnyx, Meta, MercadoPago), que verifican HMAC a
// mano en vez de traer el SDK completo del proveedor.
function verifyResendWebhookSignature(req, secret) {
    if (!secret || !req.rawBody) return false;

    const svixId = req.headers['svix-id'] || req.headers['webhook-id'];
    const svixTimestamp = req.headers['svix-timestamp'] || req.headers['webhook-timestamp'];
    const svixSignature = req.headers['svix-signature'] || req.headers['webhook-signature'];
    if (!svixId || !svixTimestamp || !svixSignature) return false;

    // Ventana de 5 minutos contra ataques de repetición con un payload
    // interceptado viejo.
    const tsSeconds = parseInt(svixTimestamp, 10);
    if (!Number.isFinite(tsSeconds) || Math.abs(Date.now() / 1000 - tsSeconds) > 300) return false;

    let secretBytes;
    try {
        secretBytes = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
    } catch {
        return false;
    }

    const signedContent = `${svixId}.${svixTimestamp}.${req.rawBody.toString('utf8')}`;
    const expectedSig = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');
    const expectedBuf = Buffer.from(expectedSig, 'base64');

    // svix-signature trae 1+ firmas separadas por espacio, cada una con
    // forma "v1,<base64>" (rotación de secretos) -- alcanza con que UNA
    // coincida.
    return String(svixSignature).split(' ').some(part => {
        const candidate = part.split(',')[1];
        if (!candidate) return false;
        let candidateBuf;
        try {
            candidateBuf = Buffer.from(candidate, 'base64');
        } catch {
            return false;
        }
        return candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf);
    });
}

// GET — verificación de Resend (no requerida pero útil)
router.get('/email', (req, res) => {
    res.json({ status: 'Email webhook active', domain: process.env.EMAIL_DOMAIN });
});

// POST — Resend manda aquí cada email entrante
router.post('/email', async (req, res) => {
    // Responder 200 inmediatamente para evitar reintentos de Resend
    res.status(200).json({ received: true });

    const RESEND_WEBHOOK_SECRET = process.env.RESEND_WEBHOOK_SECRET;
    if (!RESEND_WEBHOOK_SECRET) {
        console.error('[EMAIL] RESEND_WEBHOOK_SECRET no configurado -- rechazando, no se puede verificar la firma');
        return;
    }
    if (!verifyResendWebhookSignature(req, RESEND_WEBHOOK_SECRET)) {
        console.error('[EMAIL] Firma de webhook inválida -- posible spoofing, rechazado');
        return;
    }

    try {
        const payload = req.body.data || req.body;

        // El webhook (`email.received`) sólo trae metadata -- ver
        // fetchReceivedEmail en emailChannel.js.
        const fromEmail = payload.from || '';
        const toEmail   = Array.isArray(payload.to) ? payload.to[0] : (payload.to || '');
        const subject   = payload.subject || '(sin asunto)';
        const emailId   = payload.email_id;

        console.log(`[EMAIL] 📩 Entrante: ${fromEmail} → ${toEmail} | ${subject}`);

        if (!fromEmail || !toEmail || !emailId) {
            console.warn('[EMAIL] Payload incompleto, ignorando');
            return;
        }

        // 1. Resolver tenant desde el email destino
        const tenant = await resolveTenantFromEmail(toEmail);
        if (!tenant) {
            console.warn(`[EMAIL] No se encontró tenant para: ${toEmail}`);
            return;
        }

        // 1.2 EM1: límite de envíos por remitente+tenant -- antes de pagar
        // la llamada a la Receiving API o a la IA.
        if (!checkEmailRateLimit(tenant.id, fromEmail)) {
            console.warn(`[EMAIL] Rate limit excedido para ${fromEmail} → tenant ${tenant.id}, ignorando`);
            return;
        }

        // 1.3 EM1: traer el cuerpo real + autenticación SPF/DKIM/DMARC.
        const { data: receivedEmail, error: receivingError } = await fetchReceivedEmail(emailId);
        if (receivingError || !receivedEmail) {
            console.error(`[EMAIL] No se pudo obtener el contenido real del email ${emailId}:`, receivingError);
            return;
        }

        // DMARC 'fail' es la señal fuerte de que el `From:` fue falsificado
        // (alinea dominio + SPF/DKIM según la política del dominio real) --
        // se rechaza duro, igual que un webhook sin firma válida. SPF/DKIM
        // fallando solos sin DMARC fail, o 'gray'/'unknown'/'processing_failed'
        // (remitentes con DNS incompleto, reenvíos legítimos), no bloquean --
        // solo se loguean, para no tirar abajo mails reales de negocios con
        // configuraciones imperfectas.
        const authentication = receivedEmail.authentication || {};
        if (authentication.dmarc === 'fail') {
            console.error(`[EMAIL] DMARC fail -- remitente "${fromEmail}" probablemente falsificado, rechazado (tenant ${tenant.id})`);
            return;
        }
        if (authentication.spf === 'fail' || authentication.dkim === 'fail') {
            console.warn(`[EMAIL] SPF/DKIM fail (sin DMARC fail) para "${fromEmail}" -- se procesa pero queda logueado (tenant ${tenant.id})`, authentication);
        }

        const bodyText = (receivedEmail.text && receivedEmail.text.trim())
            || (typeof receivedEmail.html === 'string' ? receivedEmail.html.replace(/<[^>]+>/g, '').trim() : '')
            || subject; // último recurso real: mensaje sin texto ni html

        if (!bodyText.trim()) {
            console.warn('[EMAIL] Email sin contenido utilizable, ignorando');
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

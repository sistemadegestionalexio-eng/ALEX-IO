const { Resend } = require('resend');
const { supabaseAdmin: supabase } = require('./supabaseClient');

// Evitamos crashear la app si falta la variable de entorno al arrancar
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const EMAIL_DOMAIN = process.env.EMAIL_DOMAIN || 'alexio.online';

/**
 * Genera la dirección de email del bot para un tenant
 * Formato: bot-<tenantId_primeros8chars>@alexio.online
 */
function getBotEmail(tenantId) {
    const shortId = tenantId.replace(/-/g, '').slice(0, 8);
    return `bot-${shortId}@${EMAIL_DOMAIN}`;
}

/**
 * Resuelve el tenantId a partir del email destino
 * Ejemplo: bot-eaa787b2@alexio.online → eaa787b2... → tenantId
 */
async function resolveTenantFromEmail(toEmail) {
    // Extraer solo la dirección de email si viene con nombre display
    const emailOnly = toEmail.match(/<([^>]+)>/)
        ? toEmail.match(/<([^>]+)>/)[1]
        : toEmail;

    const match = emailOnly.match(/bot-([a-f0-9]{8})@/i);
    if (!match) {
        console.warn(`[EMAIL] Formato de email no reconocido: ${toEmail}`);
        return null;
    }
    const shortId = match[1];

    const minUuid = `${shortId}-0000-0000-0000-000000000000`;
    const maxUuid = `${shortId}-ffff-ffff-ffff-ffffffffffff`;

    const { data, error } = await supabase
        .from('users')
        .select('id, email, company_name, plan')
        .gte('id', minUuid)
        .lte('id', maxUuid)
        .limit(1)
        .maybeSingle();

    if (error) {
        console.error('[EMAIL] Error resolviendo tenant:', error.message);
    }

    return data || null;
}

/**
 * Resolver instanceId del bot activo del tenant
 */
async function resolveInstanceForTenant(tenantId) {
    const { data } = await supabase
        .from('whatsapp_sessions')
        .select('instance_id, company_name, custom_prompt')
        .eq('tenant_id', tenantId)
        .eq('status', 'online')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
        
    if (data) return data;
    
    // Fallback para tenants que solo usan correo/webchat y no tienen WhatsApp activo
    return {
        instance_id: `multi_email_${tenantId}`,
        company_name: 'ALEX IO',
        custom_prompt: ''
    };
}

/**
 * EM1 (12 dic 2026): el webhook de Resend (`email.received`) NUNCA trae el
 * cuerpo del mail -- solo metadata (from/to/subject/attachments). El cuerpo
 * real (html/text) y los resultados de autenticación (SPF/DKIM/DMARC) hay
 * que pedirlos con una segunda llamada a la Receiving API usando el
 * `email_id` que sí viene en el webhook. Confirmado el 7 jun 2026 (commit
 * dda9c98) que sin esto el body llegaba vacío y se tapó con un fallback al
 * `subject` en vez de arreglar la causa -- desde entonces el bot contestaba
 * leyendo solo el asunto, nunca el mensaje real.
 */
async function fetchReceivedEmail(emailId) {
    if (!resend) {
        return { error: 'La API de Resend no está configurada (Falta RESEND_API_KEY en variables de entorno).' };
    }
    if (!emailId) {
        return { error: 'emailId faltante' };
    }
    try {
        const { data, error } = await resend.emails.receiving.get(emailId);
        if (error) {
            console.error('[EMAIL] ❌ Error pidiendo el email recibido a Resend:', error.message || error);
            return { error: error.message || 'Error de la Receiving API' };
        }
        return { data };
    } catch (err) {
        console.error('[EMAIL] ❌ Excepción pidiendo el email recibido a Resend:', err.message);
        return { error: err.message };
    }
}

/**
 * Enviar email de respuesta al cliente
 */
async function sendEmailReply({ to, subject, html, text, fromName, tenantId }) {
    const shortId = tenantId.replace(/-/g, '').slice(0, 8);
    const fromEmail = `bot-${shortId}@${EMAIL_DOMAIN}`;

    try {
        if (!resend) {
            throw new Error('La API de Resend no está configurada (Falta RESEND_API_KEY en variables de entorno).');
        }

        // Cargar marca blanca si aplica
        let displayName = fromName || 'ALEX IO';
        if (tenantId) {
            try {
                const { getPartnerBranding } = require('./whiteLabelService');
                const branding = await getPartnerBranding(tenantId);
                if (branding && branding.name) {
                    displayName = branding.name;
                }
            } catch (brandErr) {
                console.warn('[Branding] Error in sendEmailReply:', brandErr.message);
            }
        }

        const { data, error } = await resend.emails.send({
            from:    `${displayName} <${fromEmail}>`,
            to:      [to],
            subject: subject.startsWith('Re:') ? subject : `Re: ${subject}`,
            html:    html || `<p>${text}</p>`,
            text:    text,
        });
        
        if (error) {
            console.error('[EMAIL] ❌ Error de la API de Resend:', error.message || error);
            return { success: false, error: error.message };
        }

        console.log(`[EMAIL] ✅ Reply enviado a ${to} desde ${fromEmail} (ID: ${data?.id})`);
        return { success: true, id: data?.id };
    } catch (err) {
        console.error('[EMAIL] ❌ Excepción enviando reply:', err.message);
        return { success: false, error: err.message };
    }
}

/**
 * Guardar mensaje de email en tabla messages para LiveChat
 */
async function saveEmailMessage({ tenantId, instanceId, fromEmail, toEmail, subject, content, direction }) {
    try {
        await supabase.from('messages').insert({
            instance_id:   instanceId,
            tenant_id:     tenantId,
            remote_jid:    fromEmail, // usamos el email como identificador del lead
            direction:     direction, // 'INBOUND' o 'OUTBOUND'
            message_type:  'email',
            content:       content,
            content_original: subject,  // guardamos asunto en content_original
            translation_model: 'email_channel',
            created_at:    new Date().toISOString()
        });
    } catch (e) {
        console.warn('[EMAIL] Error guardando mensaje:', e.message);
    }
}

/**
 * Enviar un email de alerta interna al dueño del negocio (no es una
 * respuesta a un cliente — sin prefijo "Re:", remitente genérico de
 * alertas). Usado como fallback cuando un webhook de la instancia
 * falla o no está configurado.
 */
async function sendOwnerAlertEmail({ to, subject, html, text, tenantId }) {
    if (!to) {
        return { success: false, error: 'No destination email provided' };
    }

    try {
        if (!resend) {
            throw new Error('La API de Resend no está configurada (Falta RESEND_API_KEY en variables de entorno).');
        }

        let displayName = 'ALEX IO';
        if (tenantId) {
            try {
                const { getPartnerBranding } = require('./whiteLabelService');
                const branding = await getPartnerBranding(tenantId);
                if (branding && branding.name) {
                    displayName = branding.name;
                }
            } catch (brandErr) {
                console.warn('[Branding] Error in sendOwnerAlertEmail:', brandErr.message);
            }
        }

        const { data, error } = await resend.emails.send({
            from: `${displayName} Alertas <alertas@${EMAIL_DOMAIN}>`,
            to: [to],
            subject,
            html: html || `<p>${text}</p>`,
            text
        });

        if (error) {
            console.error('[EMAIL] ❌ Error de la API de Resend (alerta):', error.message || error);
            return { success: false, error: error.message };
        }

        console.log(`[EMAIL] ✅ Alerta enviada a ${to} (ID: ${data?.id})`);
        return { success: true, id: data?.id };
    } catch (err) {
        console.error('[EMAIL] ❌ Excepción enviando alerta:', err.message);
        return { success: false, error: err.message };
    }
}

module.exports = {
    getBotEmail,
    resolveTenantFromEmail,
    resolveInstanceForTenant,
    sendEmailReply,
    saveEmailMessage,
    sendOwnerAlertEmail,
    fetchReceivedEmail
};

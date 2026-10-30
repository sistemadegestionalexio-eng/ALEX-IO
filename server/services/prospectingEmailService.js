/**
 * server/services/prospectingEmailService.js
 *
 * 30 oct 2026 -- Fase 4 del plan de integración de Harvey. Envío de email
 * de PROSPECCIÓN PROPIA del dueño (primer contacto frío a un negocio real
 * encontrado por Sandalphon) -- no confundir con emailChannel.js, que es
 * 100% para la marca de cada TENANT (bot-<tenantId>@alexio.online,
 * white-label). Acá el remitente es ALEX IO mismo vendiéndose, mismo
 * patrón de cliente Resend que ya usa emailChannel.js, sin dependencia
 * nueva.
 */
const { Resend } = require('resend');

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const EMAIL_DOMAIN = process.env.EMAIL_DOMAIN || 'alexio.online';
const FROM_ADDRESS = process.env.PROSPECTING_FROM_EMAIL || `hola@${EMAIL_DOMAIN}`;
const FROM_NAME = process.env.PROSPECTING_FROM_NAME || 'Alex (ALEX IO)';

/**
 * @param {{to: string, subject: string, html: string, text?: string}} params
 * @returns {Promise<{success: boolean, id?: string, error?: string}>}
 */
async function sendProspectingEmail({ to, subject, html, text }) {
    if (!to) return { success: false, error: 'Falta destinatario' };
    if (!resend) return { success: false, error: 'La API de Resend no está configurada (falta RESEND_API_KEY).' };

    try {
        const { data, error } = await resend.emails.send({
            from: `${FROM_NAME} <${FROM_ADDRESS}>`,
            to: [to],
            subject,
            html: html || `<p>${text}</p>`,
            text: text || undefined,
        });
        if (error) {
            console.error('[ProspectingEmail] ❌ Error de Resend:', error.message || error);
            return { success: false, error: error.message };
        }
        console.log(`[ProspectingEmail] ✅ Enviado a ${to} (ID: ${data?.id})`);
        return { success: true, id: data?.id };
    } catch (err) {
        console.error('[ProspectingEmail] ❌ Excepción:', err.message);
        return { success: false, error: err.message };
    }
}

module.exports = { sendProspectingEmail };

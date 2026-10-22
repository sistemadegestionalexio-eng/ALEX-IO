const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const { aiEndpointLimiter } = require('../../middleware/aiEndpointLimiter');
const { sendOwnerAlertEmail } = require('../../services/emailChannel');
const { getConfiguredAdminEmails } = require('../../utils/adminConfig');

const isDev = process.env.NODE_ENV !== 'production';
function safeError(error) {
  return isDev ? (error && error.message) : 'Error interno del servidor';
}

// POST /api/saas/support/ask
// El cliente pregunta al bot de soporte antes de abrir un ticket
router.post('/support/ask', aiEndpointLimiter, async (req, res) => {
    const { question, history } = req.body;
    const tenantId = req.tenant.id;

    if (!question?.trim()) {
        return res.status(400).json({ error: 'question es requerido' });
    }

    const SUPPORT_SYSTEM_PROMPT = `Sos el asistente de soporte técnico
de ALEX IO, una plataforma de IA conversacional para WhatsApp y otros
canales. Tu trabajo es responder dudas de los usuarios sobre cómo usar
la plataforma.

Podés ayudar con:
- Cómo conectar WhatsApp, Telegram, Instagram, LINE, etc.
- Cómo crear y configurar bots
- Cómo usar campañas masivas
- Cómo ver leads y CRM
- Preguntas de facturación y planes
- Errores comunes y cómo resolverlos

Si la pregunta es sobre un problema técnico grave, un bug real,
o algo que requiere acceso a la cuenta del usuario, respondé:
"ESCALATE: [descripción breve del problema]"
(solo esa línea, nada más)

También tenés que ESCALAR de inmediato (responder con "ESCALATE: [motivo]") si el usuario:
- Manifiesta no entender las explicaciones dadas ("no entiendo", "sigo sin entender", "explicame de nuevo", "no te entiendo", etc.)
- Expresa frustración, enojo o insatisfacción ("no funciona", "es una basura", "no me sirve de nada", "sigue fallando", etc.)
- Solicita de forma explícita hablar con soporte humano, hablar con un asesor, abrir un ticket o soporte técnico.

Si podés responder y resolver la duda, hacelo en máximo 3 oraciones claras y directas en español.
NO inventes información que no sabés con certeza.`;

    try {
        let anthropicMessages = [];
        if (Array.isArray(history) && history.length > 0) {
            // Map roles to 'user' and 'assistant'
            anthropicMessages = history.map(msg => ({
                // Acepta 'bot' (formato de CustomerSupport.jsx) y 'assistant'
                // (formato de WebChatWidget.jsx) -- los dos frontends que
                // llaman a este endpoint construyen el historial distinto.
                role: (msg.role === 'bot' || msg.role === 'assistant') ? 'assistant' : 'user',
                content: msg.content
            }));

            // Ensure the last message matches the current question
            const lastMsg = anthropicMessages[anthropicMessages.length - 1];
            if (lastMsg && lastMsg.role === 'user' && lastMsg.content !== question) {
                anthropicMessages.push({ role: 'user', content: question });
            } else if (!lastMsg || lastMsg.role !== 'user') {
                anthropicMessages.push({ role: 'user', content: question });
            }
        } else {
            anthropicMessages = [{ role: 'user', content: question }];
        }

        // Limit history to last 8 messages
        if (anthropicMessages.length > 8) {
            anthropicMessages = anthropicMessages.slice(-8);
        }

        // Anthropic requires the first message to be from 'user'
        while (anthropicMessages.length > 0 && anthropicMessages[0].role !== 'user') {
            anthropicMessages.shift();
        }

        // Ensure alternating user/assistant messages
        const finalMessages = [];
        for (const msg of anthropicMessages) {
            if (finalMessages.length === 0) {
                finalMessages.push(msg);
            } else {
                const prev = finalMessages[finalMessages.length - 1];
                if (prev.role !== msg.role) {
                    finalMessages.push(msg);
                } else {
                    prev.content += "\n" + msg.content;
                }
            }
        }

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': process.env.ANTHROPIC_API_KEY,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: 'claude-haiku-4-5-20251001', // modelo más barato para soporte
                max_tokens: 300,
                messages: finalMessages.length > 0 ? finalMessages : [{ role: 'user', content: question }],
                system: SUPPORT_SYSTEM_PROMPT
            })
        });

        const data = await response.json();
        const answer = data.content?.[0]?.text || '';

        // Si la IA no pudo resolver, crear ticket automático
        if (answer.startsWith('ESCALATE:')) {
            const escalateReason = answer.replace('ESCALATE:', '').trim();

            // Fetch user info to get email and managed_by_partner_id.
            // 18 julio 2026: encadenar .catch() directo sobre el query
            // builder de supabase-js rompía SIEMPRE con "...catch is not
            // a function" -- no es una Promise real hasta que se resuelve
            // (mismo patrón de bug ya visto y corregido en /my-connectors,
            // sección 37 de CLAUDE.md). Esto hacía que /support/ask
            // devolviera 500 en el 100% de los casos donde la IA decidía
            // escalar a un ticket -- confirmado en vivo contra producción.
            let dbUser = null;
            try {
                const { data } = await supabase
                    .from('users')
                    .select('email, managed_by_partner_id')
                    .eq('id', tenantId)
                    .single();
                dbUser = data;
            } catch (dbErr) {
                console.warn('[Soporte] No se pudo leer datos del usuario para el ticket:', dbErr.message);
            }

            const { data: ticket, error } = await supabase
                .from('support_tickets')
                .insert({
                    tenant_id:  tenantId,
                    partner_id: dbUser?.managed_by_partner_id || null,
                    subject:    `Auto-escalado: ${question.slice(0, 80)}`,
                    message:    `Pregunta: ${question}\n\nMotivo: ${escalateReason}`,
                    priority:   'normal',
                    status:     'open'
                })
                .select()
                .single();

            if (error) {
                console.error('[Soporte] Error creando ticket:', error.message);
            }

            // 18 julio 2026: el insert viejo a lead_alerts nunca lo leía
            // nadie (GET /api/superadmin/alerts calcula sus alertas en vivo
            // desde otras tablas, jamás consulta lead_alerts) -- un ticket
            // podía quedar abierto indefinidamente sin que ningún humano se
            // enterara salvo que entrara a revisar la pestaña manualmente.
            // Reemplazado por un email real a los SuperAdmin configurados,
            // mismo helper que ya usan las alertas de lead caliente y de
            // escalado del agente de seguimiento.
            const requesterEmail = dbUser?.email || req.tenant.email || 'Usuario desconocido';
            const adminEmails = getConfiguredAdminEmails();
            if (adminEmails.length > 0) {
                await Promise.all(adminEmails.map(to => sendOwnerAlertEmail({
                    to,
                    subject: `🎫 Nuevo ticket de soporte — ${requesterEmail}`,
                    text: `Usuario: ${requesterEmail}\n\nPregunta: ${question}\n\nMotivo de escalado: ${escalateReason}\n\nTicket ID: ${ticket?.id || '(no se pudo crear -- revisar logs)'}\n\nRevisalo en SuperAdmin -> Control Center -> Tickets.`,
                }).catch(err => console.error('[Soporte] Error enviando email de alerta de ticket:', err.message))));
            } else {
                console.warn('[Soporte] Ticket creado pero SUPERADMIN_EMAILS está vacío -- nadie recibió notificación.');
            }

            return res.json({
                resolved: false,
                message: 'Esta consulta requiere atención del equipo de soporte. Ya abrimos un ticket por vos.',
                ticket_id: ticket?.id,
            });
        }

        res.json({ resolved: true, answer });
    } catch (err) {
        console.error('[SUPPORT AI] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

/**
 * server/routes/followupApproval.js
 *
 * Ruta pública (sin JWT -- el dueño la clickea desde un email, no está
 * logueado en el dashboard) para aprobar/rechazar los mensajes sensibles
 * que el agente de seguimiento encola en vez de mandar solo (Fase 3,
 * CLAUDE.md sección 22). Seguridad vía token HMAC firmado
 * (server/utils/followupApprovalToken.js), no vía sesión.
 */

const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { verifyApprovalToken } = require('../utils/followupApprovalToken');
const optOutService = require('../services/optOutService');
const { sendFollowUp } = require('../services/followUpAgentService');

const db = () => supabaseAdmin || supabase;

function renderResult(res, { title, message, ok }) {
    res.status(ok ? 200 : 400).send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:480px;margin:60px auto;padding:0 20px;color:#222;text-align:center}
h1{font-size:1.3rem}p{color:#555}</style></head>
<body><h1>${title}</h1><p>${message}</p></body></html>`);
}

router.get('/:token/approve', async (req, res) => {
    await resolveApproval(req, res, 'approve');
});

router.get('/:token/reject', async (req, res) => {
    await resolveApproval(req, res, 'reject');
});

async function resolveApproval(req, res, expectedAction) {
    const decoded = verifyApprovalToken(req.params.token);
    if (!decoded || decoded.action !== expectedAction) {
        return renderResult(res, { title: 'Link inválido', message: 'Este link no es válido o fue manipulado.', ok: false });
    }

    const { data: item, error } = await db()
        .from('followup_approval_queue')
        .select('*')
        .eq('id', decoded.queueId)
        .maybeSingle();

    if (error || !item) {
        return renderResult(res, { title: 'No encontrado', message: 'Este pedido de aprobación ya no existe.', ok: false });
    }

    if (item.status !== 'pending') {
        return renderResult(res, {
            title: 'Ya resuelto',
            message: `Este mensaje ya fue ${item.status === 'sent' ? 'aprobado y enviado' : item.status === 'rejected' ? 'rechazado' : 'procesado'} anteriormente.`,
            ok: true
        });
    }

    if (new Date(item.expires_at) < new Date()) {
        await db().from('followup_approval_queue').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return renderResult(res, { title: 'Expirado', message: 'Pasaron más de 48hs -- este pedido de aprobación venció y no se envió nada.', ok: false });
    }

    if (expectedAction === 'reject') {
        await db().from('followup_approval_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return renderResult(res, { title: 'Descartado', message: 'El mensaje no se va a enviar.', ok: true });
    }

    // Aprobar: mandar de verdad, respetando opt-out (puede haber cambiado
    // entre que se encoló y que el dueño aprobó) y la ventana de 24hs/
    // template real (puede haber pasado bastante tiempo entre que se
    // encoló y que el dueño lo aprueba -- se reusa sendFollowUp() en vez
    // de reimplementar el envío, para no duplicar esa lógica).
    const optedOut = await optOutService.isOptedOut(item.tenant_id, 'whatsapp', item.phone);
    if (optedOut) {
        await db().from('followup_approval_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return renderResult(res, { title: 'No enviado', message: 'El cliente se dio de baja de estos mensajes desde que se encoló -- no se envió nada.', ok: false });
    }

    const result = await sendFollowUp({
        tenantId: item.tenant_id,
        instanceId: item.instance_id,
        phone: item.phone,
        message: item.draft_message,
        lastMessageAt: item.last_message_at,
        templateName: item.template_name,
        templateParams: item.template_params || undefined,
        templateLanguage: 'es'
    });

    if (!result.sent) {
        return renderResult(res, {
            title: 'No se pudo enviar',
            message: `No se pudo enviar (${result.reason || 'motivo desconocido'}). El pedido sigue pendiente, podés reintentar el link más tarde.`,
            ok: false
        });
    }

    await db().from('followup_approval_queue').update({ status: 'sent', resolved_at: new Date().toISOString() }).eq('id', item.id);
    return renderResult(res, { title: 'Enviado ✅', message: 'El mensaje se envió correctamente.', ok: true });
}

module.exports = router;

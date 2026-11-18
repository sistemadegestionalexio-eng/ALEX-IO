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
const { verifyApprovalToken } = require('../utils/followupApprovalToken');
const { resolveApprovalById } = require('../services/followUpAgentService');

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

    const result = await resolveApprovalById(decoded.queueId, expectedAction);

    switch (result.code) {
        case 'not_found':
            return renderResult(res, { title: 'No encontrado', message: 'Este pedido de aprobación ya no existe.', ok: false });
        case 'already_resolved':
            return renderResult(res, {
                title: 'Ya resuelto',
                message: `Este mensaje ya fue ${result.status === 'sent' ? 'aprobado y enviado' : result.status === 'rejected' ? 'rechazado' : 'procesado'} anteriormente.`,
                ok: true
            });
        case 'expired':
            return renderResult(res, { title: 'Expirado', message: 'Pasaron más de 48hs -- este pedido de aprobación venció y no se envió nada.', ok: false });
        case 'rejected':
            return renderResult(res, { title: 'Descartado', message: 'El mensaje no se va a enviar.', ok: true });
        case 'opted_out':
            return renderResult(res, { title: 'No enviado', message: 'El cliente se dio de baja de estos mensajes desde que se encoló -- no se envió nada.', ok: false });
        case 'deferred':
            return renderResult(res, {
                title: 'No se pudo verificar',
                message: 'No se pudo verificar la baja de este contacto por un error temporal de base. El pedido sigue pendiente -- probá el link de nuevo en unos minutos.',
                ok: false
            });
        case 'send_failed':
            return renderResult(res, {
                title: 'No se pudo enviar',
                message: `No se pudo enviar (${result.reason || 'motivo desconocido'}). El pedido sigue pendiente, podés reintentar el link más tarde.`,
                ok: false
            });
        case 'sent':
            return renderResult(res, { title: 'Enviado ✅', message: 'El mensaje se envió correctamente.', ok: true });
        default:
            return renderResult(res, { title: 'Error', message: 'Ocurrió un error inesperado.', ok: false });
    }
}

module.exports = router;

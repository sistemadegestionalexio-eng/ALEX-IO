/**
 * server/routes/prospectingApproval.js
 *
 * 30 oct 2026 -- Fase 4 del plan de integración de Harvey. Ruta pública
 * (sin JWT -- el dueño la clickea desde un email, no está logueado) para
 * aprobar/rechazar el primer contacto de prospección propia. Mismo diseño
 * exacto que routes/followupApproval.js (seguridad vía token HMAC,
 * server/utils/followupApprovalToken.js), copiado y adaptado a
 * prospectingOutreachService en vez de followUpAgentService.
 */
const express = require('express');
const router = express.Router();
const { verifyApprovalToken } = require('../utils/followupApprovalToken');
const { resolveOutreachById } = require('../services/prospectingOutreachService');

const TOKEN_KIND = 'prospecting';

function renderResult(res, { title, message, ok }) {
    res.status(ok ? 200 : 400).send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:480px;margin:60px auto;padding:0 20px;color:#222;text-align:center}
h1{font-size:1.3rem}p{color:#555}</style></head>
<body><h1>${title}</h1><p>${message}</p></body></html>`);
}

router.get('/:token/approve', async (req, res) => {
    await resolve(req, res, 'approve');
});

router.get('/:token/reject', async (req, res) => {
    await resolve(req, res, 'reject');
});

async function resolve(req, res, expectedAction) {
    const decoded = verifyApprovalToken(req.params.token);
    if (!decoded || decoded.action !== expectedAction || decoded.kind !== TOKEN_KIND) {
        return renderResult(res, { title: 'Link inválido', message: 'Este link no es válido o fue manipulado.', ok: false });
    }

    const result = await resolveOutreachById(decoded.queueId, expectedAction);

    switch (result.code) {
        case 'not_found':
            return renderResult(res, { title: 'No encontrado', message: 'Este pedido de aprobación ya no existe.', ok: false });
        case 'already_resolved':
            return renderResult(res, {
                title: 'Ya resuelto',
                message: `Este email ya fue ${result.status === 'sent' ? 'aprobado y enviado' : result.status === 'rejected' ? 'rechazado' : 'procesado'} anteriormente.`,
                ok: true,
            });
        case 'expired':
            return renderResult(res, { title: 'Expirado', message: 'Pasaron más de 72hs -- este pedido de aprobación venció y no se envió nada.', ok: false });
        case 'rejected':
            return renderResult(res, { title: 'Descartado', message: 'El email no se va a enviar.', ok: true });
        case 'send_failed':
            return renderResult(res, {
                title: 'No se pudo enviar',
                message: `No se pudo enviar (${result.reason || 'motivo desconocido'}). El pedido sigue pendiente, podés reintentar el link más tarde.`,
                ok: false,
            });
        case 'sent':
            return renderResult(res, { title: 'Enviado ✅', message: 'El email se envió correctamente.', ok: true });
        default:
            return renderResult(res, { title: 'Error', message: 'Ocurrió un error inesperado.', ok: false });
    }
}

module.exports = router;

/**
 * server/routes/promptRefinementApproval.js
 *
 * Ruta pública (sin JWT -- el dueño la clickea desde un email, no está
 * logueado en el dashboard) para aprobar/rechazar una sugerencia de
 * refinamiento de prompt (Fase B, CLAUDE.md sección 52/53). Mismo patrón
 * exacto que server/routes/followupApproval.js -- seguridad vía token HMAC
 * firmado (server/utils/followupApprovalToken.js, con kind='prompt_refinement').
 */

const express = require('express');
const router = express.Router();
const { verifyApprovalToken } = require('../utils/followupApprovalToken');
const { resolvePromptRefinementById } = require('../services/promptRefinementService');

function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderResult(res, { title, message, detail, ok }) {
    res.status(ok ? 200 : 400).send(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:60px auto;padding:0 20px;color:#222;text-align:center}
h1{font-size:1.3rem}p{color:#555}blockquote{text-align:left;background:#f5f5f5;padding:12px 16px;border-radius:8px;white-space:pre-wrap}</style></head>
<body><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${detail ? `<blockquote>${escapeHtml(detail)}</blockquote>` : ''}</body></html>`);
}

router.get('/:token/approve', async (req, res) => {
    await resolveApproval(req, res, 'approve');
});

router.get('/:token/reject', async (req, res) => {
    await resolveApproval(req, res, 'reject');
});

async function resolveApproval(req, res, expectedAction) {
    const decoded = verifyApprovalToken(req.params.token);
    if (!decoded || decoded.action !== expectedAction || decoded.kind !== 'prompt_refinement') {
        return renderResult(res, { title: 'Link inválido', message: 'Este link no es válido o fue manipulado.', ok: false });
    }

    const result = await resolvePromptRefinementById(decoded.queueId, expectedAction);

    switch (result.code) {
        case 'not_found':
            return renderResult(res, { title: 'No encontrado', message: 'Esta sugerencia ya no existe.', ok: false });
        case 'already_resolved':
            return renderResult(res, {
                title: 'Ya resuelto',
                message: `Esta sugerencia ya fue ${result.status === 'applied' ? 'aprobada y aplicada' : result.status === 'rejected' ? 'rechazada' : 'procesada'} anteriormente.`,
                ok: true
            });
        case 'expired':
            return renderResult(res, { title: 'Expirado', message: 'Pasó el plazo de vigencia -- esta sugerencia venció y no se aplicó nada.', ok: false });
        case 'rejected':
            return renderResult(res, { title: 'Descartado', message: 'La sugerencia no se va a aplicar.', ok: true });
        case 'stale':
            return renderResult(res, {
                title: 'El prompt cambió',
                message: 'El prompt del bot fue editado a mano desde que se generó esta sugerencia -- para no pisar esa edición, no se aplicó nada. Podés volver a activar el refinamiento desde el panel si querés una sugerencia nueva.',
                ok: false
            });
        case 'apply_failed':
            return renderResult(res, {
                title: 'No se pudo aplicar',
                message: `No se pudo aplicar el prompt nuevo (${result.reason || 'motivo desconocido'}). La sugerencia sigue pendiente, podés reintentar el link más tarde.`,
                ok: false
            });
        case 'applied':
            return renderResult(res, {
                title: 'Aplicado ✅',
                message: 'El prompt nuevo ya está activo:',
                detail: result.suggestedPrompt,
                ok: true
            });
        default:
            return renderResult(res, { title: 'Error', message: 'Ocurrió un error inesperado.', ok: false });
    }
}

module.exports = router;

/**
 * server/utils/followupApprovalToken.js
 *
 * Tokens firmados (HMAC, sin estado) para los links de aprobar/rechazar
 * que recibe el dueño por email cuando el agente de seguimiento encola
 * un mensaje sensible (Fase 3, CLAUDE.md sección 22). Mismo patrón que
 * server/utils/channelLinkToken.js -- no se guarda el token en la base,
 * solo se firma el ID de la fila de `followup_approval_queue` y se
 * verifica la firma al click.
 *
 * 17 julio 2026 (Fase B, CLAUDE.md sección 52/53): se agrega un campo
 * `kind` opcional al payload firmado para que la misma lógica HMAC sirva
 * también a `prompt_refinement_queue` (sugerencias de refinamiento de
 * prompt), sin duplicar sign()/verify()/timing-safe-compare en un
 * archivo aparte. Default 'followup' preserva el comportamiento exacto
 * para los 3 callers existentes (enqueueApproval, followupApproval.js,
 * followupDashboard.js), que no pasan este argumento.
 */

const crypto = require('crypto');

function getSecret() {
    const secret = process.env.CHANNEL_LINK_SECRET || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('CHANNEL_LINK_SECRET o JWT_SECRET es requerido para firmar links de aprobación de seguimiento');
    }
    return secret;
}

function base64url(input) {
    return Buffer.from(input).toString('base64url');
}

function unbase64url(input) {
    return Buffer.from(input, 'base64url').toString('utf8');
}

function sign(payload) {
    return crypto
        .createHmac('sha256', getSecret())
        .update(payload)
        .digest('base64url');
}

/**
 * @param {string} queueId - id de la fila en followup_approval_queue (o prompt_refinement_queue si kind='prompt_refinement')
 * @param {'approve'|'reject'} action
 * @param {'followup'|'prompt_refinement'} [kind] - a qué cola pertenece el id firmado
 */
function createApprovalToken(queueId, action, kind = 'followup') {
    if (!queueId) throw new Error('queueId is required');
    if (action !== 'approve' && action !== 'reject') throw new Error('action must be approve or reject');

    const body = JSON.stringify({ id: queueId, a: action, v: 1, k: kind });
    const encoded = base64url(body);
    const signature = sign(encoded).slice(0, 32);

    return `${encoded}.${signature}`;
}

function verifyApprovalToken(token) {
    if (!token || !token.includes('.')) return null;

    const [encoded, signature] = token.split('.');
    if (!encoded || !signature) return null;

    try {
        const expected = sign(encoded).slice(0, 32);
        const sigBuf = Buffer.from(signature);
        const expBuf = Buffer.from(expected);

        if (sigBuf.length !== expBuf.length) return null;
        if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

        const payload = JSON.parse(unbase64url(encoded));

        if (payload.v !== 1) return null;
        if (!payload.id || (payload.a !== 'approve' && payload.a !== 'reject')) return null;

        return { queueId: payload.id, action: payload.a, kind: payload.k || 'followup' };
    } catch {
        return null;
    }
}

module.exports = { createApprovalToken, verifyApprovalToken };

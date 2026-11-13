/**
 * server/services/whatsapp/wolfClient.js
 *
 * Cliente HTTP hacia Wolf (el orquestador propio de Franqui, repo aparte
 * en C:\Users\Admin2\Desktop\wolf, deployado en su propio Render) -- ver
 * Wolf's src/index.ts para el contrato real de /v1/turn y
 * /v1/approvals/:id/confirm.
 *
 * Deliberadamente sin reintentos ni cola -- si Wolf no responde, el
 * caller (ownerAssistantService.js) cae al Q&A viejo determinístico en
 * el mismo turno, no se bloquea esperando. Wolf es opcional por diseño:
 * si WOLF_API_URL no está configurada, isWolfConfigured() devuelve false
 * y nunca se intenta la llamada de red.
 */

const DEFAULT_TIMEOUT_MS = 20000;

function isWolfConfigured() {
    return !!process.env.WOLF_API_URL;
}

async function postJson(path, body, timeoutMs) {
    const baseUrl = process.env.WOLF_API_URL;
    if (!baseUrl) throw new Error('WOLF_API_URL no configurada');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || `Wolf respondió ${res.status}`);
        return data;
    } finally {
        clearTimeout(timeout);
    }
}

/**
 * Un turno de conversación con Wolf. `idempotencyKey` debería ser el
 * msg.key.id real de Baileys -- si WhatsApp redelivera el mismo mensaje
 * (reintento de red, no una pregunta nueva del dueño), Wolf devuelve el
 * mismo resultado cacheado en vez de re-ejecutar una acción sensible dos
 * veces.
 */
async function callWolfTurn(tenantId, message, idempotencyKey, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return postJson('/v1/turn', { tenantId, message, idempotencyKey }, timeoutMs);
}

/**
 * Confirma una acción sensible que Wolf dejó en pending_approval. `token`
 * es el secreto de un solo uso que Wolf entregó en pendingApprovals[].token
 * dentro de la respuesta de callWolfTurn() -- nunca se persiste en ningún
 * lado de este lado tampoco, solo vive en memoria mientras se espera la
 * confirmación del dueño (ver pendingWolfApprovals en ownerAssistantService.js).
 */
async function confirmWolfApproval(tenantId, approvalId, token, action, params, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return postJson(`/v1/approvals/${encodeURIComponent(approvalId)}/confirm`, { tenantId, token, action, params }, timeoutMs);
}

module.exports = { isWolfConfigured, callWolfTurn, confirmWolfApproval };

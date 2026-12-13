/**
 * unifyportAPI.js — cliente mínimo de UnifyPort (https://www.unifyport.ai/docs/).
 *
 * UnifyPort es un agregador: una sola API para WhatsApp, Telegram, Facebook,
 * LINE, X, Zalo y TikTok. Este cliente cubre lo que necesita ALEX IO para
 * TikTok: alta de cuenta, autorización por QR, estado, envío y baja.
 *
 * Auth: header `X-Api-Key` con la key del workspace (server-side).
 * Base: https://api.unifyport.ai
 *
 * Variables de entorno:
 *   UNIFYPORT_API_KEY           - key del workspace (obligatoria para usar)
 *   UNIFYPORT_REGION            - region a asignar a la cuenta (la exige create)
 *   UNIFYPORT_SIGNING_SECRET    - secreto del webhook (ver unifyportWebhook.js)
 *   UNIFYPORT_BASE_URL          - override para tests
 *
 * Lo que NO está confirmado contra la API real (no tenemos key todavía) y por
 * eso queda aislado acá:
 *   - el cuerpo exacto de POST /v1/messages (se asume { account_id, to, text })
 *   - el nombre de la ruta de regiones (no se usa: la region viene por env)
 * Cualquier ajuste es en este archivo y nada más.
 */

const crypto = require('crypto');

const BASE_URL = process.env.UNIFYPORT_BASE_URL || 'https://api.unifyport.ai';
const API_KEY = process.env.UNIFYPORT_API_KEY;
const TIMEOUT_MS = 15000;

function configurado() {
    return Boolean(API_KEY);
}

async function pedir(ruta, { method = 'GET', body } = {}) {
    if (!API_KEY) {
        throw new Error('[UnifyPort] Falta UNIFYPORT_API_KEY');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const resp = await fetch(`${BASE_URL}${ruta}`, {
            method,
            headers: {
                'X-Api-Key': API_KEY,
                'Content-Type': 'application/json',
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: controller.signal,
        });
        const texto = await resp.text();
        let datos = null;
        try { datos = texto ? JSON.parse(texto) : null; } catch (_) { datos = { raw: texto }; }
        if (!resp.ok) {
            const detalle = datos?.error?.message || datos?.message || texto.slice(0, 200);
            throw new Error(`[UnifyPort] ${method} ${ruta} -> ${resp.status}: ${detalle}`);
        }
        return datos;
    } finally {
        clearTimeout(timer);
    }
}

/** Alta de una cuenta de canal. Para TikTok: auth_mode 'qrcode' (o 'session'). */
async function crearCuenta({ nombre, region, authMode = 'qrcode', provider = 'tiktok' }) {
    return pedir('/v1/accounts', {
        method: 'POST',
        body: {
            name: nombre,
            provider,
            auth_mode: authMode,
            region: region || process.env.UNIFYPORT_REGION,
        },
    });
}

async function estadoCuenta(accountId) {
    return pedir(`/v1/accounts/${encodeURIComponent(accountId)}`);
}

async function iniciarQr(accountId) {
    return pedir(`/v1/accounts/${encodeURIComponent(accountId)}/auth/qr/start`, { method: 'POST', body: {} });
}

async function consultarQr(accountId) {
    return pedir(`/v1/accounts/${encodeURIComponent(accountId)}/auth/qr/check`, { method: 'POST', body: {} });
}

async function eliminarCuenta(accountId) {
    return pedir(`/v1/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' });
}

/** Envío. La forma del cuerpo está por confirmar contra la API real. */
async function enviarMensaje({ accountId, to, text }) {
    return pedir('/v1/messages', {
        method: 'POST',
        body: { account_id: accountId, to, text },
    });
}

// ── webhook ───────────────────────────────────────────────────────────────

const TOLERANCIA_MS = 5 * 60 * 1000;

/**
 * UnifyPort firma con `X-Device-Signature` = HMAC-SHA256(signing_secret,
 * `X-Device-Timestamp + "." + rawBody`) y exige rechazar timestamps fuera de
 * una ventana para cortar replay.
 *
 * Devuelve { ok: true } o { ok: false, motivo }.
 */
function verificarFirmaWebhook({ rawBody, timestamp, signature, secret, ahora = Date.now() }) {
    if (!secret) return { ok: false, motivo: 'sin_secreto' };
    if (!signature || !timestamp) return { ok: false, motivo: 'sin_firma' };

    // El timestamp viene en segundos o milisegundos según el proveedor: se
    // aceptan los dos y se exige que esté dentro de la ventana.
    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum)) return { ok: false, motivo: 'timestamp_invalido' };
    const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
    if (Math.abs(ahora - tsMs) > TOLERANCIA_MS) return { ok: false, motivo: 'timestamp_vencido' };

    const cuerpo = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''));
    const esperado = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.`)
        .update(cuerpo)
        .digest('hex');

    const limpia = String(signature).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(limpia)) return { ok: false, motivo: 'firma_mal_formada' };

    const a = Buffer.from(limpia, 'hex');
    const b = Buffer.from(esperado, 'hex');
    if (a.length !== b.length) return { ok: false, motivo: 'firma_mal_formada' };
    return crypto.timingSafeEqual(a, b) ? { ok: true } : { ok: false, motivo: 'firma_invalida' };
}

module.exports = {
    configurado,
    crearCuenta,
    estadoCuenta,
    iniciarQr,
    consultarQr,
    eliminarCuenta,
    enviarMensaje,
    verificarFirmaWebhook,
    BASE_URL,
    TOLERANCIA_MS,
};

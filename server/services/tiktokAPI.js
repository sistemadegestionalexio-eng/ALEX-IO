/**
 * tiktokAPI.js — Cliente TikTok Business API v2
 *
 * FIXES v2:
 * - Token cache por tenant (Map keyed by appId) — antes era global y compartido
 * - sendMessage recibe credentials del tenant como parámetro
 * - verifyTikTokSignature acepta appSecret por parámetro (multi-tenant safe)
 * - Retry automático una vez si el token expiró mid-request
 */

const axios = require('axios');
const crypto = require('crypto');
const pino = require('pino');

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const BASE_URL = 'https://open.tiktokapis.com/v2';

// ─── Token cache por tenant (keyed by appId) ─────────────────────────────────
// Fix crítico: antes era let _cachedToken / _tokenExpiresAt globales
// compartidos entre todos los tenants — todos usaban el mismo token.

const _tokenCache = new Map(); // key: appId → { token, expiresAt }

async function getAccessToken(appId, appSecret) {
    if (!appId || !appSecret) {
        throw Object.assign(
            new Error('TIKTOK_APP_ID and TIKTOK_APP_SECRET must be configured for this tenant'),
            { code: 'MISSING_CREDENTIALS', retryable: false }
        );
    }

    const cached = _tokenCache.get(appId);
    if (cached && Date.now() < cached.expiresAt - 60_000) {
        return cached.token;
    }

    const res = await axios.post(`${BASE_URL}/oauth/token/`, {
        client_key: appId,
        client_secret: appSecret,
        grant_type: 'client_credentials',
    }, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 10_000,
    });

    if (res.data?.error?.code && res.data.error.code !== 'ok') {
        throw Object.assign(
            new Error(`TikTok OAuth error: ${res.data.error.message}`),
            { code: res.data.error.code, retryable: false }
        );
    }

    _tokenCache.set(appId, {
        token: res.data.access_token,
        expiresAt: Date.now() + (res.data.expires_in * 1000)
    });

    logger.info({ event: 'tiktok_token_refreshed', appId, expiresIn: res.data.expires_in },
        'TikTok access token refreshed for tenant');

    return res.data.access_token;
}

// ─── Send message ─────────────────────────────────────────────────────────────

/**
 * @param {string} recipientId - TikTok open_id of the recipient
 * @param {string} text - Message text
 * @param {Object} credentials - { tiktokAppId, tiktokAppSecret } from tenant config
 */
async function sendMessage(recipientId, text, credentials = {}) {
    const appId     = credentials.tiktokAppId     || process.env.TIKTOK_APP_ID;
    const appSecret = credentials.tiktokAppSecret || process.env.TIKTOK_APP_SECRET;

    const token = await getAccessToken(appId, appSecret);

    const res = await axios.post(
        `${BASE_URL}/business/message/send/`,
        {
            recipient: { open_id: recipientId },
            message: { message_type: 'text', text: { text } },
        },
        {
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json; charset=UTF-8',
            },
            timeout: 15_000,
        }
    );

    if (res.data?.error?.code && res.data.error.code !== 'ok') {
        // Token expirado mid-request — limpiar caché de este tenant y reintentar una vez
        if (res.data.error.code === 'access_token_expired') {
            _tokenCache.delete(appId);
            logger.warn({ event: 'tiktok_token_expired_retry', appId },
                'Token expired mid-request, retrying with fresh token');
            return sendMessage(recipientId, text, credentials); // retry once
        }
        throw Object.assign(
            new Error(`TikTok send error: ${res.data.error.message}`),
            { code: res.data.error.code, retryable: false }
        );
    }

    logger.info({ event: 'tiktok_message_sent', recipientId, appId },
        'Message sent via TikTok');
    return res.data;
}

// ─── Webhook signature verification ──────────────────────────────────────────
//
// TikTok firma con: HMAC-SHA256( timestamp + nonce + rawBody )
// IMPORTANTE: Express debe recibir el raw body (Buffer) para esta ruta.

/**
 * @param {Object} req - Express request (needs rawBody Buffer)
 * @param {string} [appSecretOverride] - Use tenant's appSecret if available
 */
function verifyTikTokSignature(req, appSecretOverride = null) {
    const appSecret = appSecretOverride || process.env.TIKTOK_APP_SECRET;

    if (!appSecret) {
        if (process.env.NODE_ENV === 'production') {
            throw Object.assign(
                new Error('TIKTOK_APP_SECRET not configured — cannot verify webhook in production'),
                { status: 500 }
            );
        }
        logger.warn({ event: 'tiktok_signature_skipped', reason: 'TIKTOK_APP_SECRET not set' },
            'Skipping TikTok HMAC verification (dev mode only)');
        return;
    }

    const signature = req.headers['x-tt-signature'];
    const timestamp = req.headers['x-tt-timestamp'];
    const nonce     = req.headers['x-tt-nonce'];

    if (!signature || !timestamp || !nonce) {
        throw Object.assign(new Error('Missing TikTok signature headers'), { status: 401 });
    }

    // Replay attack protection: reject requests older than 5 minutes
    const age = Date.now() - (parseInt(timestamp, 10) * 1000);
    if (age > 300_000) {
        throw Object.assign(new Error('TikTok signature expired (>5min)'), { status: 401 });
    }

    // 23 julio 2026 (bug real, mismo patrón que Discord): la firma HMAC se
    // calcula sobre los BYTES CRUDOS que mandó TikTok. index.js monta un
    // express.json() global que ya consumió el body para cuando llega acá --
    // reconstruirlo con JSON.stringify(req.body) NO reproduce los bytes
    // originales (orden de claves, espacios, unicode), así que la
    // verificación fallaba con 401 ante cualquier webhook real. Se usa
    // req.rawBody (capturado por el verify callback global, mismo mecanismo
    // que Meta/Binance).
    const rawBody = req.rawBody
        ? req.rawBody.toString('utf8')
        : (Buffer.isBuffer(req.body) ? req.body.toString('utf8') : JSON.stringify(req.body));

    const expected = crypto
        .createHmac('sha256', appSecret)
        .update(timestamp + nonce + rawBody)
        .digest('hex');

    if (signature.length !== expected.length ||
        !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
        throw Object.assign(new Error('Invalid TikTok HMAC signature'), { status: 401 });
    }

    logger.info({ event: 'tiktok_signature_valid' }, 'TikTok webhook signature verified');
}

// ─── Cache management ─────────────────────────────────────────────────────────

function clearTokenCache(appId) {
    if (appId) {
        _tokenCache.delete(appId);
    } else {
        _tokenCache.clear(); // clear all (used in tests)
    }
}

// ─── Capabilities ─────────────────────────────────────────────────────────────

function capabilities() {
    return {
        platform: 'tiktok',
        audio: false,
        templates: false,
        buttons: false
    };
}

module.exports = { sendMessage, verifyTikTokSignature, getAccessToken, clearTokenCache, capabilities };

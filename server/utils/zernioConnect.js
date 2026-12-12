/**
 * server/utils/zernioConnect.js
 *
 * Helpers para el flujo de conexión de Zernio (WhatsApp/Instagram/Facebook,
 * ver server/routes/saas/zernioConnectAdmin.js + server/routes/zernioOAuthCallback.js).
 *
 * Confirmado contra el spec OpenAPI real de Zernio (29 agosto 2026, no
 * inventado -- github.com/zernio-dev, api version 1.0.4):
 *   - `GET /v1/connect/{platform}?profileId=X&redirect_url=Y` (Bearer
 *     ZERNIO_API_KEY) devuelve `{authUrl}` -- Zernio aloja TODA la UI de
 *     Meta (login + selección de página/número), sin necesitar FB.login()
 *     ni SDK de Facebook de nuestro lado. En "modo estándar" (sin
 *     `headless=true`), al completar el login Zernio redirige el navegador
 *     a nuestro `redirect_url` agregando `connected={platform}&profileId=X
 *     &accountId=Y&username=Z` -- el `accountId` real ya viene resuelto,
 *     sin necesitar una segunda llamada de "selección".
 *   - Para WhatsApp, `onboarding=business_app` (default si se omite) pide
 *     el flujo de Coexistence (WhatsApp Business App); `onboarding=api`
 *     pide el flujo estándar de Cloud API (número nuevo).
 *   - Cada tenant necesita su propio "profile" de Zernio (`POST
 *     /v1/profiles`) antes de poder conectar cualquier plataforma --
 *     mismo criterio para todo el flujo (una sola cuenta Zernio de ALEX IO,
 *     un profile por tenant).
 *
 * Mismo patrón de state firmado HMAC que ghlOAuth.js/manychatOAuth.js -- no
 * se reinventa el esquema.
 */
const crypto = require('crypto');
const axios = require('axios');

const STATE_TTL_MS = 10 * 60 * 1000;
const ZERNIO_API_BASE = 'https://zernio.com/api/v1';

function trimTrailingSlash(value) {
    return String(value || '').replace(/\/+$/, '');
}

// ZN1 (12 dic 2026, pedido del dueño): este secreto firma el state de
// OAuth de Zernio -- si cae a JWT_SECRET, cualquiera que calcule/filtre
// JWT_SECRET puede forjar un state válido para CUALQUIER tenant/instancia
// (ver verifyOAuthState) y secuestrar la conexión de WhatsApp/Instagram/
// Facebook de otro comercio. Antes caía a JWT_SECRET (o a getJwtSecret(),
// el default hardcodeado de desarrollo) si esta variable no estaba --
// fallar cerrado en vez de reusar un secreto de otro dominio.
function getStateSecret() {
    const secret = process.env.ZERNIO_OAUTH_STATE_SECRET;
    if (!secret) {
        throw new Error('ZERNIO_OAUTH_STATE_SECRET no configurado en el servidor');
    }
    return secret;
}

function getZernioApiKey() {
    return (process.env.ZERNIO_API_KEY || '').replace(/['"]/g, '').trim();
}

function getApiBaseUrl(req) {
    const explicit = process.env.ZERNIO_API_BASE_URL_OVERRIDE
        || process.env.PUBLIC_API_URL
        || process.env.RENDER_EXTERNAL_URL
        || process.env.VITE_API_URL;

    if (explicit) return trimTrailingSlash(explicit);

    const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'https';
    const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
    return host ? `${proto}://${host}` : 'http://localhost:3000';
}

function getFrontendBaseUrl(req) {
    const explicit = process.env.FRONTEND_URL
        || process.env.CLIENT_URL
        || process.env.APP_URL
        || process.env.VITE_APP_URL;

    if (explicit) return trimTrailingSlash(explicit);

    const origin = req?.headers?.origin;
    if (origin) return trimTrailingSlash(origin);

    // 10 sep 2026: sin ninguna de las env vars de arriba (caso real
    // confirmado en producción -- ninguna estaba cargada), y sin header
    // Origin (una redirección top-level de Zernio no lo manda), este
    // fallback caía en getApiBaseUrl(req) -- el BACKEND, no el frontend --
    // dejando al usuario viendo "ALEX IO Backend API is running" en vez de
    // volver al dashboard tras conectar. Fallback real a la URL de
    // producción del frontend en vez de la del backend.
    return 'https://alexio.online';
}

function getCallbackUrl(req) {
    return process.env.ZERNIO_REDIRECT_URI
        || `${getApiBaseUrl(req)}/api/zernio/oauth/callback`;
}

function normalizeReturnTo(returnTo) {
    if (!returnTo || typeof returnTo !== 'string') return '/?zernio=success';
    if (!returnTo.startsWith('/') || returnTo.startsWith('//')) return '/?zernio=success';
    return returnTo;
}

function signPayload(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = crypto
        .createHmac('sha256', getStateSecret())
        .update(body)
        .digest('base64url');
    return `${body}.${signature}`;
}

function createOAuthState({ tenantId, instanceId, platform, email, returnTo }) {
    return signPayload({
        tenantId,
        instanceId,
        platform,
        email: email || null,
        returnTo: normalizeReturnTo(returnTo),
        nonce: crypto.randomBytes(16).toString('hex'),
        issuedAt: Date.now()
    });
}

function verifyOAuthState(state) {
    if (!state || typeof state !== 'string' || !state.includes('.')) {
        throw new Error('missing_state');
    }

    const [body, signature] = state.split('.');
    const expected = crypto
        .createHmac('sha256', getStateSecret())
        .update(body)
        .digest('base64url');

    const providedBuffer = Buffer.from(signature || '');
    const expectedBuffer = Buffer.from(expected);
    if (providedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(providedBuffer, expectedBuffer)) {
        throw new Error('invalid_state_signature');
    }

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.tenantId) throw new Error('missing_tenant');
    if (!payload.instanceId) throw new Error('missing_instance');
    if (!payload.platform) throw new Error('missing_platform');
    if (!payload.issuedAt || Date.now() - payload.issuedAt > STATE_TTL_MS) {
        throw new Error('expired_state');
    }

    return {
        tenantId: payload.tenantId,
        instanceId: payload.instanceId,
        platform: payload.platform,
        email: payload.email || null,
        returnTo: normalizeReturnTo(payload.returnTo)
    };
}

function appendOAuthResult(baseUrl, returnTo, params) {
    const target = new URL(normalizeReturnTo(returnTo), `${trimTrailingSlash(baseUrl)}/`);
    Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null) target.searchParams.set(key, value);
    });
    return target.toString();
}

// 10 sep 2026: un doble click real en "CONECTAR" (o dos tabs/reintentos
// casi simultáneos) puede disparar 2 requests en paralelo para el MISMO
// tenant antes de que el primero termine de crear su profile -- ambos ven
// `zernio_profile_id` vacío en el SELECT y ambos crean un profile nuevo en
// Zernio, dejando uno huérfano del lado de Zernio (nunca se persiste en
// nuestra base, cuenta para el tope de cuentas de la cuenta de Zernio sin
// que se note acá). `pendingProfileCreations` dedupea por tenantId DENTRO
// de este mismo proceso: la segunda llamada concurrente espera la misma
// promesa en vez de arrancar su propia creación. No cubre 2 workers
// distintos corriendo al mismo tiempo (requeriría un lock distribuido de
// Redis) -- alcance suficiente para el caso real reportado (un usuario
// haciendo doble click en un solo request al backend).
const pendingProfileCreations = new Map();

/**
 * Asegura que el tenant tenga un "profile" de Zernio -- lo crea la primera
 * vez (POST /v1/profiles) y lo persiste en business_settings.zernio_profile_id
 * para reusarlo en cualquier plataforma que conecte después.
 */
async function ensureZernioProfile(db, tenantId) {
    const { data: settings } = await db
        .from('business_settings')
        .select('zernio_profile_id')
        .eq('tenant_id', tenantId)
        .maybeSingle();

    if (settings?.zernio_profile_id) return settings.zernio_profile_id;

    if (pendingProfileCreations.has(tenantId)) {
        return pendingProfileCreations.get(tenantId);
    }

    const creationPromise = createZernioProfile(db, tenantId).finally(() => {
        pendingProfileCreations.delete(tenantId);
    });
    pendingProfileCreations.set(tenantId, creationPromise);
    return creationPromise;
}

async function createZernioProfile(db, tenantId) {
    const apiKey = getZernioApiKey();
    if (!apiKey) throw new Error('ZERNIO_API_KEY no configurada en el servidor');

    // Re-chequeo por si otra request (de OTRO proceso/worker) ya lo creó
    // mientras esta esperaba el lock en memoria de arriba.
    const { data: recheck } = await db
        .from('business_settings')
        .select('zernio_profile_id')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    if (recheck?.zernio_profile_id) return recheck.zernio_profile_id;

    const createRes = await axios.post(`${ZERNIO_API_BASE}/profiles`, {
        name: `alexio_${String(tenantId).slice(0, 8)}`
    }, {
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        timeout: 15000
    });

    const profileId = createRes.data?.profile?._id;
    if (!profileId) throw new Error('Zernio no devolvió un profile._id válido');

    const { error: upsertErr } = await db
        .from('business_settings')
        .upsert({ tenant_id: tenantId, zernio_profile_id: profileId }, { onConflict: 'tenant_id' });

    if (upsertErr) {
        console.warn('[ZERNIO-CONNECT] Profile creado en Zernio pero no se pudo persistir en business_settings:', upsertErr.message);
    }

    return profileId;
}

/**
 * Pide a Zernio la URL de autorización real para una plataforma dada.
 * `onboarding` solo aplica a WhatsApp -- 'business_app' (default, Coexistence)
 * o 'api' (Cloud API estándar, número nuevo).
 */
async function getZernioAuthorizationUrl({ req, profileId, platform, state, onboarding }) {
    const apiKey = getZernioApiKey();
    if (!apiKey) throw new Error('ZERNIO_API_KEY no configurada en el servidor');

    // Nuestro state firmado viaja embebido en el propio redirect_url que le
    // pasamos a Zernio -- Zernio preserva la query string existente y le
    // agrega la suya (`connected`, `accountId`, `username`) al redirigir de
    // vuelta (confirmado en el spec: "Result params are appended with the
    // URL API, so an existing query string is preserved").
    const redirectUrl = `${getCallbackUrl(req)}?zstate=${encodeURIComponent(state)}`;

    const params = { profileId, redirect_url: redirectUrl };
    if (platform === 'whatsapp') {
        params.onboarding = onboarding === 'api' ? 'api' : 'business_app';
    }

    const res = await axios.get(`${ZERNIO_API_BASE}/connect/${encodeURIComponent(platform)}`, {
        params,
        headers: { Authorization: `Bearer ${apiKey}` },
        timeout: 15000
    });

    if (!res.data?.authUrl) throw new Error('Zernio no devolvió authUrl');
    return res.data.authUrl;
}

module.exports = {
    ZERNIO_API_BASE,
    appendOAuthResult,
    createOAuthState,
    ensureZernioProfile,
    getApiBaseUrl,
    getCallbackUrl,
    getFrontendBaseUrl,
    getZernioApiKey,
    getZernioAuthorizationUrl,
    verifyOAuthState
};

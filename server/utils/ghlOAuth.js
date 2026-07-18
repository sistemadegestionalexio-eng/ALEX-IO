const crypto = require('crypto');
const { getJwtSecret } = require('../middleware/auth');

const STATE_TTL_MS = 10 * 60 * 1000;

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function getStateSecret() {
  return process.env.GHL_OAUTH_STATE_SECRET || process.env.JWT_SECRET || getJwtSecret();
}

function getApiBaseUrl(req) {
  const explicit = process.env.GHL_API_BASE_URL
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

  return getApiBaseUrl(req);
}

function getRedirectUri(req) {
  return process.env.GHL_REDIRECT_URI
    || `${getApiBaseUrl(req)}/api/ghl/oauth/callback`;
}

function getGhlClientId() {
  return process.env.GHL_CLIENT_ID || '';
}

function getGhlClientSecret() {
  return process.env.GHL_CLIENT_SECRET || '';
}

function normalizeReturnTo(returnTo) {
  if (!returnTo || typeof returnTo !== 'string') return '/?ghl=success';
  if (!returnTo.startsWith('/') || returnTo.startsWith('//')) return '/?ghl=success';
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

function createOAuthState({ tenantId, instanceId, email, returnTo }) {
  return signPayload({
    tenantId,
    instanceId,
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
  if (!payload.issuedAt || Date.now() - payload.issuedAt > STATE_TTL_MS) {
    throw new Error('expired_state');
  }

  return {
    tenantId: payload.tenantId,
    instanceId: payload.instanceId,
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

function buildAuthorizationUrl({ req, state }) {
  const clientId = getGhlClientId();
  if (!clientId) throw new Error('missing_ghl_client_id');

  const authUrl = new URL('https://marketplace.gohighlevel.com/oauth/chooselocation');
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', getRedirectUri(req));
  authUrl.searchParams.set('scope', 'contacts.readonly contacts.write');
  authUrl.searchParams.set('state', state);
  return authUrl.toString();
}

module.exports = {
  appendOAuthResult,
  buildAuthorizationUrl,
  createOAuthState,
  getFrontendBaseUrl,
  getRedirectUri,
  getGhlClientId,
  getGhlClientSecret,
  verifyOAuthState
};

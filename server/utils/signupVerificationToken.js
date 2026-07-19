/**
 * signupVerificationToken.js
 * Token firmado HMAC-SHA256 de corta duración que prueba que un
 * `pending_signups.id` ya verificó su WhatsApp -- mismo patrón ya usado
 * en este repo para deep links de canales (`channelLinkToken.js`) y
 * links de aprobación (`followupApprovalToken.js`), no se inventa un
 * esquema nuevo. `POST /api/auth/register` lo exige y lo verifica antes
 * de crear la cuenta real.
 */
const crypto = require('crypto');

const TOKEN_TTL_MS = 30 * 60 * 1000; // 30 min para completar el paso 3 (email/contraseña)

function getSecret() {
    const secret = process.env.SIGNUP_TOKEN_SECRET || process.env.JWT_SECRET;
    if (!secret) throw new Error('SIGNUP_TOKEN_SECRET or JWT_SECRET is required');
    return secret;
}

function sign(body) {
    return crypto.createHmac('sha256', getSecret()).update(body).digest('base64url');
}

function createSignupVerificationToken({ signupId }) {
    if (!signupId) throw new Error('signupId is required');
    const body = Buffer.from(JSON.stringify({ sid: signupId, iat: Date.now(), v: 1 })).toString('base64url');
    return `${body}.${sign(body)}`;
}

function verifySignupVerificationToken(token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;

    const [body, signature] = token.split('.');
    if (!body || !signature) return null;

    const expected = sign(body);
    const providedBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expected);
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        return null;
    }

    let payload;
    try {
        payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
        return null;
    }

    if (payload.v !== 1 || !payload.sid || !payload.iat) return null;
    if (Date.now() - payload.iat > TOKEN_TTL_MS) return null;

    return { signupId: payload.sid };
}

module.exports = { createSignupVerificationToken, verifySignupVerificationToken };

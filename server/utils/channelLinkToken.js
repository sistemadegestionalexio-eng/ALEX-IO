const crypto = require('crypto');

function getSecret() {
  const secret = process.env.CHANNEL_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('CHANNEL_LINK_SECRET or JWT_SECRET is required for channel deep links');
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

function createChannelStartToken({ tenantId, channel }) {
  if (!tenantId) throw new Error('tenantId is required');
  if (!channel) throw new Error('channel is required');

  const body = JSON.stringify({ t: tenantId, c: channel, v: 1 });
  const encoded = base64url(body);
  const signature = sign(encoded).slice(0, 32);

  return `${encoded}.${signature}`;
}

function verifyChannelStartToken(token, expectedChannel) {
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
    if (expectedChannel && payload.c !== expectedChannel) return null;
    if (!payload.t) return null;

    return { tenantId: payload.t, channel: payload.c };
  } catch {
    return null;
  }
}

module.exports = { createChannelStartToken, verifyChannelStartToken };

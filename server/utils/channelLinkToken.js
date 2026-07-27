const crypto = require('crypto');

function getSecret() {
  const secret = process.env.CHANNEL_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('CHANNEL_LINK_SECRET or JWT_SECRET is required for channel deep links');
  }
  return String(secret).replace(/['"]/g, '').trim();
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

  if (channel === 'telegram') {
    const cleanUuid = String(tenantId).replace(/-/g, '');
    const sig = crypto.createHmac('sha256', getSecret()).update(`tg:${cleanUuid}`).digest('hex').slice(0, 16);
    return `${cleanUuid}_${sig}`;
  }

  const body = JSON.stringify({ t: tenantId, c: channel, v: 1 });
  const encoded = base64url(body);
  const signature = sign(encoded).slice(0, 32);

  return `${encoded}.${signature}`;
}

function verifyChannelStartToken(token, expectedChannel) {
  if (!token) return null;

  const tgMatch = String(token).trim().match(/^([0-9a-fA-F]{32})_([0-9a-fA-F]{16})$/);
  if (tgMatch) {
    const cleanUuid = tgMatch[1].toLowerCase();
    const sig = tgMatch[2].toLowerCase();
    const expectedSig = crypto.createHmac('sha256', getSecret()).update(`tg:${cleanUuid}`).digest('hex').slice(0, 16);

    if (sig === expectedSig) {
      const formattedUuid = `${cleanUuid.slice(0,8)}-${cleanUuid.slice(8,12)}-${cleanUuid.slice(12,16)}-${cleanUuid.slice(16,20)}-${cleanUuid.slice(20)}`;
      return { tenantId: formattedUuid, channel: 'telegram' };
    }
    return null;
  }

  if (!token.includes('.')) return null;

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

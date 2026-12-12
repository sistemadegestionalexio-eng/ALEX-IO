// webchatSenderToken.js -- 12 dic 2026 (LC1).
//
// El widget de WebChat (público, sin JWT) mandaba `senderId` 100% elegido
// por el visitante (client/src/components/WebChatWidget.jsx generaba
// `web_user_${Math.random()...}` y lo mandaba crudo en cada mensaje y en
// el evento de socket `webchat:join`). Cualquiera podía mandar CUALQUIER
// senderId -- incluido el de otro visitante, si lo conocía/filtraba de
// algún lado (logs, un screenshot, otro bug) -- y así:
//   1. secuestrar el hilo de conversación de otro visitante (mandar
//      mensajes que se persisten bajo su identidad), o
//   2. unirse a su room de Socket.IO (`webchat:join`) y escuchar en vivo
//      las respuestas del bot que le llegan a ese visitante real.
// Mismo patrón HMAC ya usado en utils/channelLinkToken.js para esto
// mismo (firmar un identificador para que el cliente no pueda inventar
// uno ajeno), portado acá: el servidor es el único que puede EMITIR un
// senderId válido (ver GET /webchat/session en webhooks-multi.js); el
// cliente solo puede usar el que le dieron, nunca inventar uno nuevo.
const crypto = require('crypto');

function getSecret() {
    const secret = process.env.WEBCHAT_SENDER_SECRET || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('WEBCHAT_SENDER_SECRET o JWT_SECRET es requerido para firmar senderIds de WebChat');
    }
    return String(secret).replace(/['"]/g, '').trim();
}

function signSenderId(tenantId, senderId) {
    // Atado a tenantId -- una firma válida para el senderId "x" bajo el
    // tenant A no debe servir para reclamar el mismo string bajo el
    // tenant B (aunque coincidan por casualidad).
    return crypto.createHmac('sha256', getSecret()).update(`${tenantId}:${senderId}`).digest('base64url');
}

function verifySenderId(tenantId, senderId, signature) {
    if (!tenantId || !senderId || !signature) return false;
    try {
        const expected = signSenderId(tenantId, senderId);
        const sigBuf = Buffer.from(String(signature));
        const expBuf = Buffer.from(expected);
        if (sigBuf.length !== expBuf.length) return false;
        return crypto.timingSafeEqual(sigBuf, expBuf);
    } catch {
        return false;
    }
}

function issueSenderId(tenantId) {
    const senderId = `web_${crypto.randomBytes(12).toString('base64url')}`;
    return { senderId, signature: signSenderId(tenantId, senderId) };
}

module.exports = { signSenderId, verifySenderId, issueSenderId };

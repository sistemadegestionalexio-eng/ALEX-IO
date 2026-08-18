// telnyxVoiceRelay.js -- webhook de TeXML que Telnyx llama cuando entra
// una llamada real al número configurado. Devuelve TeXML (compatible con
// TwiML) indicándole a Telnyx que conecte la llamada a nuestro WebSocket
// de Conversation Relay (telnyxConversationRelayService.js, Fase 0).
//
// Mismo patrón de verificación de firma ed25519 que telnyxWebhook.js/
// telnyxCallWebhook.js -- fail-closed si TELNYX_PUBLIC_KEY está
// configurada, rechaza en producción si no lo está. A diferencia de esos
// dos, este webhook llega como application/x-www-form-urlencoded (TeXML
// es compatible con TwiML, mismo formato que Twilio) en vez de JSON -- por
// eso hizo falta agregar `verify` también a express.urlencoded() en
// index.js (17 agosto 2026), que antes no capturaba req.rawBody para este
// tipo de contenido.
const express = require('express');
const router = express.Router();
const { CONVERSATION_RELAY_WS_PATH } = require('../services/telnyxConversationRelayService');
const { verifyTelnyxSignature } = require('../utils/telnyxSignature');

function xmlEscape(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function getRelayWsUrl(req) {
    const explicit = process.env.TELNYX_VOICE_RELAY_BASE_URL
        || process.env.PUBLIC_API_URL
        || process.env.RENDER_EXTERNAL_URL;

    let base;
    if (explicit) {
        base = explicit.replace(/\/+$/, '');
    } else {
        const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        base = `${proto}://${host}`;
    }
    // wss:// -- Conversation Relay exige un WebSocket seguro, nunca ws:// plano.
    return base.replace(/^https?:\/\//, 'wss://') + CONVERSATION_RELAY_WS_PATH;
}

router.post('/incoming', (req, res) => {
    const sig = req.headers['telnyx-signature-ed25519'];
    const ts = req.headers['telnyx-timestamp'];
    const pub = process.env.TELNYX_PUBLIC_KEY;

    if (!pub) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[TelnyxVoiceRelay] TELNYX_PUBLIC_KEY no configurada -- rechazando webhook en producción.');
            return res.sendStatus(403);
        }
        console.warn('[TelnyxVoiceRelay] TELNYX_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).');
    } else {
        const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';
        const result = verifyTelnyxSignature({ signature: sig, timestamp: ts, rawBody, publicKeyBase64: pub });
        if (!result.ok) {
            console.warn('[TelnyxVoiceRelay] Firma inválida o ausente -- rechazando:', result.reason);
            return res.sendStatus(403);
        }
    }

    const relayWsUrl = getRelayWsUrl(req);
    // 17 agosto 2026: language/transcriptionProvider como defaults
    // razonables (español, motor propio de Telnyx) -- NO confirmados
    // todavía contra una llamada real. Pendiente de la Fase 0 (informe
    // "ALEX IO Voz en Vivo"): validar el código de idioma exacto que
    // Telnyx espera para español y qué proveedor de transcripción da
    // mejor resultado en la práctica.
    const language = process.env.TELNYX_VOICE_RELAY_LANGUAGE || 'es';
    const transcriptionProvider = process.env.TELNYX_VOICE_RELAY_STT_PROVIDER || 'telnyx';
    const voice = process.env.TELNYX_VOICE_RELAY_VOICE || 'Telnyx.Natural.abbie';
    const welcomeGreeting = 'Hola, estás hablando con el bot de prueba de ALEX IO. Decime algo y te lo repito.';

    console.log(`📞 [TelnyxVoiceRelay] Llamada entrante -- from=${req.body?.From} to=${req.body?.To} -- conectando a ${relayWsUrl}`);

    const texml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${xmlEscape(relayWsUrl)}"
      voice="${xmlEscape(voice)}"
      language="${xmlEscape(language)}"
      transcriptionProvider="${xmlEscape(transcriptionProvider)}"
      welcomeGreeting="${xmlEscape(welcomeGreeting)}"
    />
  </Connect>
</Response>`;

    res.set('Content-Type', 'text/xml');
    res.status(200).send(texml);
});

module.exports = router;

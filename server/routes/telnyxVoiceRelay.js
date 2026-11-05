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
const { signRelayToken } = require('../services/telnyxRelayToken');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');

const db = () => supabaseAdmin || supabase;

// Fase 2 (CLAUDE.md sección 108) -- resuelve qué tenant es dueño del
// número real al que están llamando ("To" del webhook de Telnyx), mismo
// patrón de aislamiento ya usado en el resto del proyecto: se busca contra
// whatsapp_sessions (provider='telnyx_voice', external_mapping_key=el
// número E.164) en vez de confiar en nada que venga del lado del cliente.
// Devuelve null si el número no está provisionado por nadie (mantiene el
// comportamiento genérico de Fase 0 para el número de prueba compartido)
// o si el tenant lo desactivó (status !== 'active').
async function resolveTenantVoiceSession(toNumber) {
    if (!toNumber) return null;
    try {
        const { data, error } = await db()
            .from('whatsapp_sessions')
            .select('instance_id, tenant_id, company_name, status, value')
            .eq('provider', 'telnyx_voice')
            .eq('external_mapping_key', toNumber)
            .eq('status', 'active')
            .maybeSingle();
        if (error) {
            console.warn('[TelnyxVoiceRelay] No se pudo resolver el tenant del número, usando modo genérico:', error.message);
            return null;
        }
        return data || null;
    } catch (err) {
        console.warn('[TelnyxVoiceRelay] Error resolviendo tenant del número, usando modo genérico:', err.message);
        return null;
    }
}

function xmlEscape(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Fase 2: `session` es la fila real de whatsapp_sessions si el número
// llamado ya está provisionado para un tenant (null en modo genérico de
// Fase 0) -- sus tenantId/instanceId viajan FIRMADOS (13 sep 2026, audit
// externo #2) en un token de vida corta dentro de la URL del WebSocket,
// no como query params crudos -- telnyxConversationRelayService.js
// verifica ese token y nunca confía en tenantId/instanceId sueltos de la
// query string. Este webhook ya está protegido con firma ed25519 real de
// Telnyx (más abajo), así que acá es el único lugar donde es seguro
// emitir el token.
function getRelayWsUrl(req, session) {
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
    const wsBase = base.replace(/^https?:\/\//, 'wss://') + CONVERSATION_RELAY_WS_PATH;
    if (!session) return wsBase;

    const token = signRelayToken({ tenantId: session.tenant_id, instanceId: session.instance_id });
    const query = new URLSearchParams({ token });
    return `${wsBase}?${query.toString()}`;
}

router.post('/incoming', async (req, res) => {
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

    const toNumber = req.body?.To;
    const session = await resolveTenantVoiceSession(toNumber);
    const relayWsUrl = getRelayWsUrl(req, session);

    // Fase 3 (CLAUDE.md sección 111): voz/idioma configurables por tenant
    // (routes/voiceAgentRoutes.js, POST /settings) -- guardados en `value`,
    // nunca sensibles. Si el tenant no configuró nada, o es el número
    // genérico de prueba sin tenant resuelto, cae a los defaults globales
    // por env var, igual que en Fase 0/1 -- NO confirmados todavía contra
    // una llamada real. Pendiente: validar el código de idioma exacto que
    // Telnyx espera para español y qué proveedor de transcripción da mejor
    // resultado en la práctica.
    let sessionValue = {};
    if (session?.value) {
        try { sessionValue = typeof session.value === 'string' ? JSON.parse(session.value) : session.value; } catch { sessionValue = {}; }
    }
    const language = sessionValue.language || process.env.TELNYX_VOICE_RELAY_LANGUAGE || 'es';
    const transcriptionProvider = process.env.TELNYX_VOICE_RELAY_STT_PROVIDER || 'telnyx';
    // 1 nov 2026: 'Telnyx.Natural.abbie' habla en inglés pese a
    // `language="es"` -- confirmado con una llamada real de prueba del
    // dialer saliente (mismo default, mismo bug). 'Telnyx.NaturalHD.albion'
    // es la voz que la propia documentación de Telnyx empareja con
    // `code="es"` en su ejemplo oficial.
    const voice = sessionValue.voice || process.env.TELNYX_VOICE_RELAY_VOICE || 'Telnyx.NaturalHD.albion';
    // Con tenant real resuelto, el saludo usa el nombre del negocio en vez
    // del genérico de prueba -- la personalización real del prompt
    // conversacional queda para la Fase 3, esto es solo el saludo inicial
    // de TeXML.
    const welcomeGreeting = session
        ? `Hola, estás hablando con el asistente de ${session.company_name || 'este negocio'}. ¿En qué te puedo ayudar?`
        : 'Hola, estás hablando con el bot de prueba de ALEX IO. Decime algo y te lo repito.';

    console.log(`📞 [TelnyxVoiceRelay] Llamada entrante -- from=${req.body?.From} to=${toNumber} tenant=${session?.tenant_id ? session.tenant_id.substring(0, 8) + '...' : 'genérico (sin provisionar)'} -- conectando a ${relayWsUrl}`);

    const texml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${xmlEscape(relayWsUrl)}"
      voice="${xmlEscape(voice)}"
      language="${xmlEscape(language)}"
      transcriptionProvider="${xmlEscape(transcriptionProvider)}"
      welcomeGreeting="${xmlEscape(welcomeGreeting)}"
      welcomeGreetingInterruptible="any"
      interruptible="any"
    />
  </Connect>
</Response>`;

    res.set('Content-Type', 'text/xml');
    res.status(200).send(texml);
});

module.exports = router;

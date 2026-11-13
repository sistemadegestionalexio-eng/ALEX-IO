// telnyxDialerRelay.js -- webhook TeXML que Telnyx llama cuando la
// llamada SALIENTE originada por outboundDialerService.js es atendida
// (mismo mecanismo que telnyxVoiceRelay.js's /incoming, pero para el
// leg de salida -- la URL se le pasa a Telnyx en el propio POST
// /texml/calls/{connection_id}, no hace falta "resolver" el tenant por
// número: ya lo sabemos, viaja en la query string).
//
// Mismo patrón de verificación de firma ed25519 que telnyxVoiceRelay.js
// -- fail-closed en producción si TELNYX_PUBLIC_KEY no está configurada.
const express = require('express');
const router = express.Router();
const { DIALER_RELAY_WS_PATH } = require('../services/dialerConversationRelayService');
const { verifyTelnyxSignature } = require('../utils/telnyxSignature');
const { signRelayToken } = require('../services/telnyxRelayToken');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');

const db = () => supabaseAdmin || supabase;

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
    const wsBase = base.replace(/^https?:\/\//, 'wss://') + DIALER_RELAY_WS_PATH;

    // 13 sep 2026 (audit externo #2, CRÍTICO confirmado): tenantId/
    // campaignId/leadId/etc. ya no viajan como query params crudos --
    // este webhook (`/answered`) ya está protegido con firma ed25519 real
    // de Telnyx (más abajo), así que estos valores en `req.query` son
    // confiables acá (los pusimos nosotros al armar la llamada saliente
    // real, Telnyx solo los reenvía) -- pero antes dialerConversationRelayService.js
    // los leía directo de la query string de la conexión WS cruda, que
    // CUALQUIERA puede alcanzar sin pasar por este webhook firmado. Se
    // firman en un token de vida corta, y el relay nunca confía en la
    // query string suelta.
    const token = signRelayToken({
        tenantId: req.query.tenantId || '',
        scriptType: req.query.scriptType || '',
        campaignId: req.query.campaignId || '',
        leadId: req.query.leadId || '',
        collectionsAccountId: req.query.collectionsAccountId || '',
        // 1 nov 2026: ver nota en outboundDialerService.js buildAnswerWebhookUrl --
        // solo true cuando el caller lo pidió explícitamente con consentimiento real.
        record: req.query.record === '1'
    });
    const query = new URLSearchParams({ token });
    return `${wsBase}?${query.toString()}`;
}

router.post('/answered', async (req, res) => {
    const sig = req.headers['telnyx-signature-ed25519'];
    const ts = req.headers['telnyx-timestamp'];
    const pub = process.env.TELNYX_PUBLIC_KEY;

    if (!pub) {
        if (process.env.NODE_ENV === 'production') {
            console.warn('[TelnyxDialerRelay] TELNYX_PUBLIC_KEY no configurada -- rechazando webhook en producción.');
            return res.sendStatus(403);
        }
        console.warn('[TelnyxDialerRelay] TELNYX_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).');
    } else {
        const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';
        const result = verifyTelnyxSignature({ signature: sig, timestamp: ts, rawBody, publicKeyBase64: pub });
        if (!result.ok) {
            console.warn('[TelnyxDialerRelay] Firma inválida o ausente -- rechazando:', result.reason);
            return res.sendStatus(403);
        }
    }

    const relayWsUrl = getRelayWsUrl(req);
    console.log(`📞 [TelnyxDialerRelay] Llamada saliente atendida -- to=${req.body?.To} -- conectando a ${relayWsUrl}`);

    // 1 nov 2026: este webhook es la señal más confiable de que la llamada
    // SE ATENDIÓ -- Telnyx solo lo llama cuando el destinatario contesta
    // (confirmado con una llamada real: la IA conversó de verdad, pero
    // dialer_call_log.status se había quedado en 'initiated' porque el
    // intento anterior de marcarlo dependía de hacer matching con el frame
    // 'setup' del WebSocket más abajo en la cadena -- más frágil que
    // marcarlo acá mismo, con el campaignId que nosotros mismos pusimos en
    // la query string y que Telnyx nos devuelve intacto). Best-effort, no
    // bloquea la respuesta TeXML si falla.
    // 8 nov 2026 (bug real encontrado con 2 llamadas de prueba sin campaña):
    // `req.query.campaignId` llega como STRING VACÍO (no undefined) cuando
    // initiateOutboundCall() se llama sin campaignId -- '' es falsy en JS,
    // así que `if (campaignId && tenantId)` se salteaba entero y el status
    // se quedaba en 'initiated' para siempre en llamadas ad-hoc/de prueba
    // (los call logs reales de campaña, que siempre llevan campaignId, no
    // tenían este problema). Ahora cubre los dos casos: si hay campaignId
    // lo usa para filtrar (igual que antes), si no hay, matchea por
    // campaign_id NULL -- nunca mezcla una llamada de campaña con una
    // ad-hoc aunque ambas estén "initiated" para el mismo tenant.
    if (req.query.tenantId) {
        let query = db().from('dialer_call_log')
            .update({ status: 'answered', updated_at: new Date().toISOString() })
            .eq('tenant_id', req.query.tenantId)
            .eq('status', 'initiated');
        query = req.query.campaignId
            ? query.eq('campaign_id', req.query.campaignId)
            : query.is('campaign_id', null);
        query
            .then(({ error }) => {
                if (error) console.warn('[TelnyxDialerRelay] No se pudo marcar answered:', error.message);
            })
            .catch((err) => console.warn('[TelnyxDialerRelay] Error marcando answered:', err.message));
    }

    // 1 nov 2026: la llamada de prueba real mostró que 'Telnyx.Natural.abbie'
    // (el default viejo) habla en inglés sin importar `language="es"` -- la
    // propia documentación de Telnyx empareja `code="es"` con la voz
    // 'Telnyx.NaturalHD.albion' en su ejemplo oficial. Además faltaba
    // `welcomeGreeting` -- sin eso el relay se queda mudo esperando que el
    // llamado hable primero, y si el STT no lo capta la llamada queda en
    // silencio total (lo que se reportó como "no me escuchó").
    const scriptType = req.query.scriptType || 'sales';
    const welcomeGreeting = scriptType === 'collections'
        ? 'Hola, te contacto de parte de ALEX IO. ¿Tenés un minuto para hablar?'
        : 'Hola, te contacto de parte de ALEX IO. ¿Cómo estás?';

    const texml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${xmlEscape(relayWsUrl)}"
      voice="${xmlEscape(process.env.TELNYX_VOICE_RELAY_VOICE || 'Telnyx.NaturalHD.albion')}"
      language="${xmlEscape(process.env.TELNYX_VOICE_RELAY_LANGUAGE || 'es')}"
      transcriptionProvider="${xmlEscape(process.env.TELNYX_VOICE_RELAY_STT_PROVIDER || 'telnyx')}"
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

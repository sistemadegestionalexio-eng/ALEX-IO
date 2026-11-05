// telnyxMetaVerifyRelay.js -- webhook TeXML temporal para capturar por
// grabación+transcripción el código de verificación por voz que lee Meta
// al verificar WhatsApp Business API sobre +13072068090 (ver CLAUDE.md
// sección 159 y el hilo de troubleshooting de esta sesión -- el
// forwarding a un celular real venía fallando por formato de número
// internacional y restricciones de Telnyx). Sin IA conversacional de por
// medio a propósito: Meta solo LEE un código una vez, no espera
// respuesta -- grabar y transcribir es más simple y confiable que
// contestar en vivo.
//
// No usa ConversationRelay -- es el verbo <Record> de TeXML directo.
const express = require('express');
const router = express.Router();
const { logInfo, logError } = require('../utils/logger');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { verifyTelnyxSignature } = require('../utils/telnyxSignature');

const db = () => supabaseAdmin || supabase;

function getPublicBaseUrl(req) {
    const explicit = process.env.TELNYX_VOICE_RELAY_BASE_URL
        || process.env.PUBLIC_API_URL
        || process.env.RENDER_EXTERNAL_URL;
    if (explicit) return explicit.replace(/\/+$/, '');
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return `${proto}://${host}`;
}

function verifySignature(req, res, label) {
    const sig = req.headers['telnyx-signature-ed25519'];
    const ts = req.headers['telnyx-timestamp'];
    const pub = process.env.TELNYX_PUBLIC_KEY;
    if (!pub) {
        if (process.env.NODE_ENV === 'production') {
            console.warn(`[${label}] TELNYX_PUBLIC_KEY no configurada -- rechazando webhook en producción.`);
            res.sendStatus(403);
            return false;
        }
        console.warn(`[${label}] TELNYX_PUBLIC_KEY no configurada -- verificación salteada (solo fuera de producción).`);
        return true;
    }
    const rawBody = req.rawBody ? req.rawBody.toString('utf8') : '';
    const result = verifyTelnyxSignature({ signature: sig, timestamp: ts, rawBody, publicKeyBase64: pub });
    if (!result.ok) {
        console.warn(`[${label}] Firma inválida o ausente -- rechazando:`, result.reason);
        res.sendStatus(403);
        return false;
    }
    return true;
}

// POST /api/telnyx/meta-verify/incoming -- Telnyx llama acá cuando entra
// la llamada de verificación de Meta a +13072068090.
router.post('/incoming', async (req, res) => {
    if (!verifySignature(req, res, 'MetaVerifyRelay')) return;

    const base = getPublicBaseUrl(req);
    const callControlId = req.body?.CallSid || req.body?.CallControlId || null;
    const fromNumber = req.body?.From || '';

    try {
        await db().from('support_call_log').insert({
            tenant_id: 'meta_verification',
            instance_id: 'meta_verify_13072068090',
            phone: fromNumber,
            call_control_id: callControlId,
            status: 'in_progress'
        });
    } catch (e) {
        console.warn('[MetaVerifyRelay] No se pudo loguear el inicio de la llamada:', e.message);
    }

    logInfo(`📞 [MetaVerifyRelay] Llamada entrante -- from=${fromNumber} -- grabando y transcribiendo`);

    const texml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Record
    maxLength="45"
    playBeep="false"
    trim="trim-silence"
    transcription="true"
    transcriptionLanguage="en-US"
    transcriptionCallback="${base}/api/telnyx/meta-verify/transcription"
    recordingStatusCallback="${base}/api/telnyx/meta-verify/recording"
  />
</Response>`;

    res.set('Content-Type', 'text/xml');
    res.status(200).send(texml);
});

// POST /api/telnyx/meta-verify/transcription -- Telnyx manda acá el texto
// transcripto una vez que termina la grabación.
// 5 nov 2026 (auditoría Codex, hallazgo alto confirmado): este callback
// público NO verificaba firma y actualizaba "la fila más reciente" por
// instance_id fijo, sin confirmar que perteneciera a ESTA llamada --
// cualquiera podía POSTear acá e inyectar una transcripción falsa en el
// log. Mismo chequeo que ya usa /incoming, más matching exacto por
// call_control_id en vez de "la última fila disponible".
router.post('/transcription', async (req, res) => {
    if (!verifySignature(req, res, 'MetaVerifyRelay')) return;
    res.sendStatus(200);
    try {
        const transcriptionText = req.body?.TranscriptionText || req.body?.transcription_text || JSON.stringify(req.body);
        const callControlId = req.body?.CallSid || req.body?.CallControlId || null;
        logInfo(`📝 [MetaVerifyRelay] Transcripción recibida: ${transcriptionText}`);

        if (!callControlId) {
            logError('[MetaVerifyRelay] Callback de transcripción sin call_control_id -- ignorado, no se actualiza ninguna fila.');
            return;
        }

        const { data: existing } = await db()
            .from('support_call_log')
            .select('id')
            .eq('instance_id', 'meta_verify_13072068090')
            .eq('call_control_id', callControlId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (!existing?.id) {
            logError(`[MetaVerifyRelay] No se encontró una llamada pendiente para call_control_id=${callControlId} -- transcripción descartada.`);
            return;
        }

        await db().from('support_call_log').update({
            outcome: { transcript: transcriptionText, raw: req.body },
            status: 'completed',
            updated_at: new Date().toISOString()
        }).eq('id', existing.id);
    } catch (e) {
        logError(`[MetaVerifyRelay] Error guardando transcripción: ${e.message}`);
    }
});

// POST /api/telnyx/meta-verify/recording -- Telnyx manda acá la URL de la
// grabación (válida 10 min) -- se guarda por si la transcripción falla.
// Mismo hallazgo y mismo fix que /transcription (ver comentario arriba).
router.post('/recording', async (req, res) => {
    if (!verifySignature(req, res, 'MetaVerifyRelay')) return;
    res.sendStatus(200);
    try {
        const recordingUrl = req.body?.RecordingUrl || req.body?.recording_url || null;
        const callControlId = req.body?.CallSid || req.body?.CallControlId || null;
        logInfo(`🎙️ [MetaVerifyRelay] Grabación lista: ${recordingUrl}`);

        if (!callControlId) {
            logError('[MetaVerifyRelay] Callback de grabación sin call_control_id -- ignorado, no se actualiza ninguna fila.');
            return;
        }

        const { data: existing } = await db()
            .from('support_call_log')
            .select('id, outcome')
            .eq('instance_id', 'meta_verify_13072068090')
            .eq('call_control_id', callControlId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (!existing?.id) {
            logError(`[MetaVerifyRelay] No se encontró una llamada pendiente para call_control_id=${callControlId} -- grabación descartada.`);
            return;
        }

        await db().from('support_call_log').update({
            outcome: { ...(existing.outcome || {}), recording_url: recordingUrl },
            updated_at: new Date().toISOString()
        }).eq('id', existing.id);
    } catch (e) {
        logError(`[MetaVerifyRelay] Error guardando grabación: ${e.message}`);
    }
});

module.exports = router;

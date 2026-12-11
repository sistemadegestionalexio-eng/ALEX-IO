/**
 * signupVerification.js
 * Registro verificado por WhatsApp (18 julio 2026) -- paso previo al
 * registro real (`POST /api/auth/register`). Público, sin JWT (el
 * usuario todavía no tiene cuenta).
 *
 * POST /start  -- valida los datos, genera un OTP de 6 dígitos, lo
 *                 manda por WhatsApp vía Telnyx (Message Template
 *                 aprobado, obligatorio porque el destinatario nunca le
 *                 escribió antes a este número -- fuera de la ventana de
 *                 24hs de Meta).
 * POST /verify -- valida el código, marca `verified_at`, devuelve un
 *                 token firmado que `POST /api/auth/register` exige.
 */
const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { validate, signupStartSchema, signupVerifySchema } = require('../middleware/validators');
const { supabaseAdmin } = require('../services/supabaseClient');
const { generateOtpCode, hashOtpCode, verifyOtpCode } = require('../utils/otpHelper');
const { createSignupVerificationToken } = require('../utils/signupVerificationToken');
const { buildTemplateComponents } = require('../services/followUpAgentService');

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutos
const MAX_OTP_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000; // 1 minuto entre reenvíos, evita spam-texting

const signupLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: process.env.NODE_ENV === 'production' ? 10 : 100,
    message: { error: 'Demasiados intentos. Esperá antes de reintentar.', code: 'SIGNUP_LIMIT_EXCEEDED' },
    standardHeaders: true,
    legacyHeaders: false
});

function normalizeWhatsapp(raw) {
    return String(raw || '').replace(/[^\d+]/g, '');
}

// 19 julio 2026: la verificación por WhatsApp queda ATADA a que el dueño
// haya dado de alta y cargado el template de Meta/Telnyx -- mientras
// SIGNUP_OTP_TEMPLATE_NAME no esté seteado, el registro simple
// (email+contraseña) sigue funcionando como antes de esta feature. El
// dueño decide cuándo activarla con solo cargar la variable, sin tocar
// código ni depender del ritmo de aprobación de Meta para que su propio
// login funcione.
function isWhatsappVerificationActive() {
    return !!process.env.SIGNUP_OTP_TEMPLATE_NAME;
}

// Público, sin JWT -- el frontend lo consulta para decidir si muestra el
// formulario de verificación de 3 pasos o el registro directo simple.
router.get('/config', (req, res) => {
    res.json({ whatsappVerificationRequired: isWhatsappVerificationActive() });
});

async function sendOtpViaWhatsapp(whatsappNumber, code) {
    const templateName = process.env.SIGNUP_OTP_TEMPLATE_NAME;
    if (!templateName) {
        console.error('[SIGNUP] Falta SIGNUP_OTP_TEMPLATE_NAME -- no se puede enviar el código');
        return { ok: false, error: 'El envío de código por WhatsApp no está configurado en el servidor.' };
    }
    try {
        const TelnyxWhatsAppAdapter = require('../services/telnyxWhatsAppAdapter');
        const adapter = new TelnyxWhatsAppAdapter();
        await adapter.sendTemplateMessage(whatsappNumber, templateName, buildTemplateComponents([code]), process.env.SIGNUP_OTP_TEMPLATE_LANGUAGE || 'es');
        return { ok: true };
    } catch (err) {
        console.error('[SIGNUP] Error enviando OTP por WhatsApp:', err.response?.data || err.message);
        return { ok: false, error: 'No se pudo enviar el código por WhatsApp. Intentá de nuevo en unos minutos.' };
    }
}

router.post('/start', signupLimiter, validate(signupStartSchema), async (req, res) => {
    if (!supabaseAdmin) {
        return res.status(501).json({ error: 'El registro requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.' });
    }

    const { fullName, address, businessDescription } = req.body;
    const whatsappNumber = normalizeWhatsapp(req.body.whatsappNumber);
    const closerTrial = req.body.closerTrial === true;

    try {
        // Evita spam-texting: si ya se pidió un código para este número
        // hace menos de 1 minuto, no mandar otro.
        const { data: recent } = await supabaseAdmin
            .from('pending_signups')
            .select('id, created_at')
            .eq('whatsapp_number', whatsappNumber)
            .is('verified_at', null)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (recent && (Date.now() - new Date(recent.created_at).getTime()) < RESEND_COOLDOWN_MS) {
            return res.status(429).json({ error: 'Esperá un minuto antes de pedir otro código.', code: 'RESEND_TOO_SOON' });
        }

        const code = generateOtpCode();
        const otpCodeHash = hashOtpCode(code);
        const otpExpiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();

        const signupInsertPayload = {
            full_name: fullName,
            address,
            whatsapp_number: whatsappNumber,
            business_description: businessDescription,
            closer_trial: closerTrial,
            otp_code_hash: otpCodeHash,
            otp_expires_at: otpExpiresAt,
            otp_attempts: 0
        };

        let { data: inserted, error: insertErr } = await supabaseAdmin
            .from('pending_signups')
            .insert(signupInsertPayload)
            .select('id')
            .single();

        // Fail-safe si la migración 55_CLOSER_TRIAL_CAMPAIGN.sql todavía
        // no corrió: no dejar caído el registro de TODO el mundo por una
        // columna nueva que solo importa para el flujo de campaña --
        // mismo patrón de reintento ya usado en este proyecto (ver
        // leadsAndBroadcast.js PUT /bots/:id). PostgREST no siempre
        // devuelve el código Postgres real (42703), y el texto del
        // mensaje difiere entre un INSERT ("Could not find the 'X'
        // column...") y un SELECT directo ("column Y.X does not exist")
        // -- se cubren ambos formatos.
        const missingCloserTrialCol =
            insertErr?.message?.match(/Could not find the '([^']+)' column/i)?.[1] ||
            insertErr?.message?.match(/column [\w.]+\.([\w]+) does not exist/i)?.[1];
        if (insertErr && missingCloserTrialCol === 'closer_trial') {
            console.warn('[SIGNUP] closer_trial no existe todavía (falta correr 55_CLOSER_TRIAL_CAMPAIGN.sql) -- insertando sin ese campo');
            delete signupInsertPayload.closer_trial;
            ({ data: inserted, error: insertErr } = await supabaseAdmin
                .from('pending_signups')
                .insert(signupInsertPayload)
                .select('id')
                .single());
        }

        if (insertErr) throw insertErr;

        const sendResult = await sendOtpViaWhatsapp(whatsappNumber, code);
        if (!sendResult.ok) {
            return res.status(503).json({ error: sendResult.error, code: 'OTP_SEND_FAILED' });
        }

        res.json({ signupId: inserted.id, expiresInSeconds: OTP_TTL_MS / 1000 });
    } catch (err) {
        console.error('[SIGNUP] Error en /start:', err.message);
        res.status(500).json({ error: 'Error interno al iniciar el registro.' });
    }
});

router.post('/verify', signupLimiter, validate(signupVerifySchema), async (req, res) => {
    if (!supabaseAdmin) {
        return res.status(501).json({ error: 'El registro requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.' });
    }
    const { signupId, code } = req.body;

    try {
        const { data: signup, error } = await supabaseAdmin
            .from('pending_signups')
            .select('id, otp_code_hash, otp_expires_at, otp_attempts, verified_at')
            .eq('id', signupId)
            .maybeSingle();

        if (error || !signup) {
            return res.status(404).json({ error: 'No se encontró el registro. Volvé a empezar.', code: 'SIGNUP_NOT_FOUND' });
        }

        if (signup.verified_at) {
            return res.status(400).json({ error: 'Este WhatsApp ya fue verificado.', code: 'ALREADY_VERIFIED' });
        }

        if (new Date(signup.otp_expires_at).getTime() < Date.now()) {
            return res.status(400).json({ error: 'El código venció. Pedí uno nuevo.', code: 'OTP_EXPIRED' });
        }

        if (signup.otp_attempts >= MAX_OTP_ATTEMPTS) {
            return res.status(400).json({ error: 'Demasiados intentos. Pedí un código nuevo.', code: 'OTP_TOO_MANY_ATTEMPTS' });
        }

        if (!verifyOtpCode(code, signup.otp_code_hash)) {
            await supabaseAdmin.from('pending_signups').update({ otp_attempts: signup.otp_attempts + 1 }).eq('id', signupId);
            return res.status(400).json({ error: 'Código incorrecto.', code: 'OTP_INVALID' });
        }

        // 10 dic 2026 (A18): antes no chequeaba el error -- si este update
        // fallaba, igual se devolvía verified:true con un token válido,
        // pero verified_at quedaba null en la base (desacuerdo silencioso
        // entre lo que se le dijo al cliente y el estado real).
        const { error: verifyErr } = await supabaseAdmin.from('pending_signups').update({ verified_at: new Date().toISOString() }).eq('id', signupId);
        if (verifyErr) throw verifyErr;

        const verificationToken = createSignupVerificationToken({ signupId });
        res.json({ verified: true, verificationToken });
    } catch (err) {
        console.error('[SIGNUP] Error en /verify:', err.message);
        res.status(500).json({ error: 'Error interno al verificar el código.' });
    }
});

module.exports = router;
module.exports.isWhatsappVerificationActive = isWhatsappVerificationActive;
module.exports.normalizeWhatsapp = normalizeWhatsapp;

/**
 * server/routes/studentAuth.js
 *
 * Login de alumno para los tenants "solo web" (tutor de idiomas / coach
 * de entrevistas) -- NO existía ningún concepto de cliente final con
 * cuenta propia en este proyecto (todo el login era de negocios, ver
 * middleware/auth.js's authenticateTenant/buildToken). Mismo patrón de
 * OTP+token firmado ya usado en routes/signupVerification.js
 * (pending_signups), pero por email en vez de WhatsApp, y emitiendo un
 * JWT de alumno separado -- NO pasa por buildToken()/authenticateTenant,
 * que asumen semántica de cuenta de negocio (partners, white-label, plan).
 *
 * Público, sin JWT previo (el alumno todavía no tiene sesión).
 *
 * POST /start  -- valida email+tenantId, genera OTP de 6 dígitos, lo
 *                 manda por email (reusa sendOwnerAlertEmail, mismo
 *                 proveedor Resend ya configurado).
 * POST /verify -- valida el código, crea/reusa la fila real en
 *                 `students`, devuelve un JWT de alumno (role: 'STUDENT').
 */
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { validate, studentOtpStartSchema, studentOtpVerifySchema } = require('../middleware/validators');
const { supabaseAdmin } = require('../services/supabaseClient');
const { generateOtpCode, hashOtpCode, verifyOtpCode } = require('../utils/otpHelper');
const { sendOwnerAlertEmail } = require('../services/emailChannel');
const { getJwtSecret } = require('../middleware/auth');
const { hasAddonForTenant } = require('../services/addonAccess');

const LOCKED_MESSAGE = 'El Tutor de Idiomas IA no está activado para este negocio todavía.';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutos
const MAX_OTP_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60 * 1000; // 1 minuto entre reenvíos
const STUDENT_JWT_TTL = '30d'; // sesión larga a propósito -- un curso real dura semanas, re-loguearse cada 24hs sería fricción real para el alumno

const studentAuthLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: process.env.NODE_ENV === 'production' ? 20 : 200,
    message: { error: 'Demasiados intentos. Esperá antes de reintentar.', code: 'STUDENT_AUTH_LIMIT_EXCEEDED' },
    standardHeaders: true,
    legacyHeaders: false
});

router.post('/start', studentAuthLimiter, validate(studentOtpStartSchema), async (req, res) => {
    if (!supabaseAdmin) {
        return res.status(501).json({ error: 'El login de alumno requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.' });
    }

    const { tenantId, email, name } = req.body;
    const normalizedEmail = String(email).trim().toLowerCase();

    try {
        // Confirmar que el tenant existe de verdad -- mismo espíritu que
        // el chequeo de tenantId del widget (nunca asumir que un UUID que
        // llega del cliente es válido).
        const { data: tenant } = await supabaseAdmin.from('users').select('id').eq('id', tenantId).maybeSingle();
        if (!tenant) return res.status(404).json({ error: 'Tenant no encontrado' });

        // "Un conector más" (1 oct 2026) -- gateado por SuperAdmin, mismo
        // patrón que whatsapp_groups_purchased/outbound_dialer_purchased.
        if (!(await hasAddonForTenant(tenantId, 'language_tutor_purchased'))) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'ADDON_NOT_PURCHASED' });
        }

        // Evita spam: si ya se pidió un código para este email en este
        // tenant hace menos de 1 minuto, no mandar otro.
        const { data: recent } = await supabaseAdmin
            .from('pending_student_otp')
            .select('id, created_at')
            .eq('tenant_id', tenantId)
            .eq('email', normalizedEmail)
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

        const { data: inserted, error: insertErr } = await supabaseAdmin
            .from('pending_student_otp')
            .insert({ tenant_id: tenantId, email: normalizedEmail, name: name || null, otp_code_hash: otpCodeHash, otp_expires_at: otpExpiresAt, otp_attempts: 0 })
            .select('id')
            .single();
        if (insertErr) throw insertErr;

        const sendResult = await sendOwnerAlertEmail({
            to: normalizedEmail,
            subject: 'Tu código de acceso',
            text: `Tu código de acceso es: ${code}\n\nVence en 10 minutos.`,
            html: `<p>Tu código de acceso es: <strong style="font-size:20px">${code}</strong></p><p>Vence en 10 minutos.</p>`,
            tenantId
        });
        if (!sendResult.success) {
            return res.status(503).json({ error: 'No se pudo enviar el código por email. Intentá de nuevo en unos minutos.', code: 'OTP_SEND_FAILED' });
        }

        res.json({ pendingId: inserted.id, expiresInSeconds: OTP_TTL_MS / 1000 });
    } catch (err) {
        console.error('[StudentAuth] Error en /start:', err.message);
        res.status(500).json({ error: 'Error interno al iniciar el login.' });
    }
});

router.post('/verify', studentAuthLimiter, validate(studentOtpVerifySchema), async (req, res) => {
    if (!supabaseAdmin) {
        return res.status(501).json({ error: 'El login de alumno requiere SUPABASE_SERVICE_ROLE_KEY en el servidor.' });
    }

    const { pendingId, code } = req.body;

    try {
        const { data: pending } = await supabaseAdmin.from('pending_student_otp').select('*').eq('id', pendingId).maybeSingle();
        if (!pending) return res.status(404).json({ error: 'Solicitud de login no encontrada' });
        if (pending.verified_at) return res.status(400).json({ error: 'Este código ya se usó.', code: 'ALREADY_VERIFIED' });
        if (new Date(pending.otp_expires_at).getTime() < Date.now()) {
            return res.status(400).json({ error: 'El código venció, pedí uno nuevo.', code: 'OTP_EXPIRED' });
        }
        if (pending.otp_attempts >= MAX_OTP_ATTEMPTS) {
            return res.status(429).json({ error: 'Demasiados intentos fallidos, pedí un código nuevo.', code: 'TOO_MANY_ATTEMPTS' });
        }

        if (!verifyOtpCode(code, pending.otp_code_hash)) {
            await supabaseAdmin.from('pending_student_otp').update({ otp_attempts: pending.otp_attempts + 1 }).eq('id', pendingId);
            return res.status(400).json({ error: 'Código incorrecto.', code: 'OTP_INVALID' });
        }

        // 10 dic 2026 (A18): antes no chequeaba el error -- ver mismo fix en
        // signupVerification.js/interviewCoachAuth.js.
        const { error: verifyErr } = await supabaseAdmin.from('pending_student_otp').update({ verified_at: new Date().toISOString() }).eq('id', pendingId);
        if (verifyErr) throw verifyErr;

        // Crea o reusa la cuenta real del alumno -- UNIQUE(tenant_id, email)
        // hace que un login repetido nunca duplique la fila.
        const { data: student, error: upsertErr } = await supabaseAdmin
            .from('students')
            .upsert({ tenant_id: pending.tenant_id, email: pending.email, name: pending.name }, { onConflict: 'tenant_id,email', ignoreDuplicates: false })
            .select('id, tenant_id, email, name')
            .single();
        if (upsertErr) throw upsertErr;

        const token = jwt.sign(
            { tenantId: student.tenant_id, studentId: student.id, email: student.email, role: 'STUDENT' },
            getJwtSecret(),
            { algorithm: 'HS256', expiresIn: STUDENT_JWT_TTL }
        );

        res.json({ token, studentId: student.id, tenantId: student.tenant_id, name: student.name });
    } catch (err) {
        console.error('[StudentAuth] Error en /verify:', err.message);
        res.status(500).json({ error: 'Error interno al verificar el código.' });
    }
});

module.exports = router;

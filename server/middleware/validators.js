const { z } = require('zod');

/**
 * Esquema de validación para la creación de una instancia de WhatsApp.
 */
const connectSchema = z.object({
    companyName: z.string().min(2, "El nombre debe tener al menos 2 caracteres").max(50, "Nombre demasiado largo"),
    customPrompt: z.string().max(1000, "El prompt es demasiado largo").optional()
});

/**
 * 14 julio 2026 (auditoría Codex): /api/auth/register solo chequeaba
 * `!email || !password` -- sin formato de email, largo mínimo de password
 * ni tipos. Endpoint de creación de cuenta, el más sensible sin validar.
 */
// 16 julio 2026: BUG CRÍTICO -- .optional() en Zod acepta `undefined` pero
// NO `null`. Login.jsx manda referralCode/referred_by_slug como
// localStorage.getItem(...) (que devuelve `null`, no `undefined`, cuando
// la clave no existe -- el caso normal, sin link de referido) y
// JSON.stringify serializa eso como `null` real en el body. Con
// .optional() esto rechazaba con 400 CUALQUIER registro nuevo sin
// referido -- bloqueó el registro público en producción. .nullable()
// además de .optional() acepta ambos casos.
// 19 julio 2026: la captación de datos (nombre completo, dirección,
// WhatsApp, descripción del negocio) es para ALEX IO, no para Meta -- se
// captura SIEMPRE al registrarse, sin importar si la verificación por
// WhatsApp (OTP, gateada por la aprobación de un template de Meta) está
// activada o no. Cuando NO hay `signupVerificationToken` (verificación
// desactivada), estos 4 campos vienen directo en el body y son
// obligatorios acá mismo (superRefine); cuando SÍ hay token, esos datos ya
// están en `pending_signups` (capturados y verificados en el paso previo)
// y no hace falta repetirlos en el body.
const registerSchema = z.object({
    email: z.string().trim().email("Email inválido").max(255),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(200),
    role: z.enum(['OWNER', 'PARTNER']).nullable().optional(),
    referralCode: z.string().max(100).nullable().optional(),
    referred_by_slug: z.string().max(100).nullable().optional(),
    // 18/19 julio 2026: registro verificado por WhatsApp -- ver
    // routes/signupVerification.js. Solo es OBLIGATORIO si el dueño activó
    // la verificación (SIGNUP_OTP_TEMPLATE_NAME configurado) -- ver el
    // chequeo real en server/index.js, POST /api/auth/register. Acá queda
    // opcional/nullable para no bloquear el registro simple mientras la
    // feature no esté activada.
    signupVerificationToken: z.string().min(1).nullable().optional(),
    fullName: z.string().trim().max(150).nullable().optional(),
    address: z.string().trim().max(300).nullable().optional(),
    whatsappNumber: z.string().trim().max(30).nullable().optional(),
    businessDescription: z.string().trim().max(1000).nullable().optional()
}).superRefine((data, ctx) => {
    if (data.signupVerificationToken) return; // datos ya capturados/verificados vía pending_signups

    if (!data.fullName || data.fullName.trim().length < 2) {
        ctx.addIssue({ path: ['fullName'], message: 'Nombre completo requerido', code: z.ZodIssueCode.custom });
    }
    if (!data.address || data.address.trim().length < 5) {
        ctx.addIssue({ path: ['address'], message: 'Dirección requerida', code: z.ZodIssueCode.custom });
    }
    if (!data.whatsappNumber || !/^\+?[0-9]{8,15}$/.test(data.whatsappNumber.trim())) {
        ctx.addIssue({ path: ['whatsappNumber'], message: 'Número de WhatsApp inválido (incluí código de país)', code: z.ZodIssueCode.custom });
    }
    if (!data.businessDescription || data.businessDescription.trim().length < 10) {
        ctx.addIssue({ path: ['businessDescription'], message: 'Contanos un poco más de tu negocio', code: z.ZodIssueCode.custom });
    }
});

/**
 * 18 julio 2026: registro verificado por WhatsApp -- paso previo al
 * registro real. Ver routes/signupVerification.js.
 */
const signupStartSchema = z.object({
    fullName: z.string().trim().min(2, 'Nombre muy corto').max(150),
    address: z.string().trim().min(5, 'Dirección muy corta').max(300),
    whatsappNumber: z.string().trim().regex(/^\+?[0-9]{8,15}$/, 'Número de WhatsApp inválido (incluí código de país)'),
    businessDescription: z.string().trim().min(10, 'Contanos un poco más de tu negocio').max(1000),
    // 11 sep 2026: viene de un link de campaña de prueba gratis (Plan
    // Closer rediseñado) -- se guarda en pending_signups.closer_trial y
    // viaja hasta POST /auth/register, donde activa closer_mode_enabled
    // automático. Opcional, default false para cualquier registro normal.
    closerTrial: z.boolean().optional()
});

const signupVerifySchema = z.object({
    signupId: z.string().uuid('signupId inválido'),
    code: z.string().regex(/^[0-9]{6}$/, 'Código inválido')
});

/**
 * Multi-usuario por tenant (ver CLAUDE.md) -- POST /api/saas/team/invite y
 * POST /api/team-invite/accept.
 */
const teamInviteSchema = z.object({
    email: z.string().trim().email('Email inválido').max(255)
});

const teamAcceptSchema = z.object({
    token: z.string().min(1),
    password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200)
});

/**
 * 30 sep 2026: login de alumno (tenants "solo web" -- tutor de idiomas /
 * coach de entrevistas). Mismo patrón de OTP que signupStartSchema/
 * signupVerifySchema, pero por email en vez de WhatsApp -- ver
 * routes/studentAuth.js.
 */
const studentOtpStartSchema = z.object({
    tenantId: z.string().uuid('tenantId inválido'),
    email: z.string().trim().email('Email inválido').max(255),
    name: z.string().trim().min(1).max(150).optional()
});

const studentOtpVerifySchema = z.object({
    pendingId: z.string().uuid('pendingId inválido'),
    code: z.string().regex(/^[0-9]{6}$/, 'Código inválido')
});

/**
 * Middleware genérico para validar el body de un request contra un esquema Zod.
 */
const validate = (schema) => (req, res, next) => {
    try {
        schema.parse(req.body);
        next();
    } catch (error) {
        if (error instanceof z.ZodError) {
            // zod v4: ZodError ya no expone `.errors` (quedó solo `.issues`,
            // que en v3 era un alias de lo mismo) -- confirmado rompía acá
            // con un 500 real al validar con v4.6.7 instalado.
            return res.status(400).json({
                error: 'Datos de entrada inválidos',
                details: error.issues.map(e => ({ path: e.path, message: e.message }))
            });
        }
        next(error);
    }
};

module.exports = {
    validate,
    connectSchema,
    registerSchema,
    signupStartSchema,
    signupVerifySchema,
    teamInviteSchema,
    teamAcceptSchema,
    studentOtpStartSchema,
    studentOtpVerifySchema
};

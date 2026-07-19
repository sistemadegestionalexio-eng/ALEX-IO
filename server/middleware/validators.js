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
const registerSchema = z.object({
    email: z.string().trim().email("Email inválido").max(255),
    password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(200),
    role: z.enum(['OWNER', 'PARTNER']).nullable().optional(),
    referralCode: z.string().max(100).nullable().optional(),
    referred_by_slug: z.string().max(100).nullable().optional(),
    // 18 julio 2026: registro verificado por WhatsApp -- ver
    // routes/signupVerification.js. Requerido para que /register acepte
    // la cuenta (ver server/index.js).
    signupVerificationToken: z.string().min(1, 'Falta verificar tu WhatsApp')
});

/**
 * 18 julio 2026: registro verificado por WhatsApp -- paso previo al
 * registro real. Ver routes/signupVerification.js.
 */
const signupStartSchema = z.object({
    fullName: z.string().trim().min(2, 'Nombre muy corto').max(150),
    address: z.string().trim().min(5, 'Dirección muy corta').max(300),
    whatsappNumber: z.string().trim().regex(/^\+?[0-9]{8,15}$/, 'Número de WhatsApp inválido (incluí código de país)'),
    businessDescription: z.string().trim().min(10, 'Contanos un poco más de tu negocio').max(1000)
});

const signupVerifySchema = z.object({
    signupId: z.string().uuid('signupId inválido'),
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
            return res.status(400).json({
                error: 'Datos de entrada inválidos',
                details: error.errors.map(e => ({ path: e.path, message: e.message }))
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
    signupVerifySchema
};

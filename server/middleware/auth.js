const jwt = require('jsonwebtoken');
const { supabase, isSupabaseEnabled } = require('../services/supabaseClient');
const { isConfiguredAdminEmail } = require('../utils/adminConfig');

const getJwtSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('⛔ JWT_SECRET is required in production. Set it in your Render Dashboard environment variables.');
    }
    return secret || 'alex-io-dev-secret-2026';
};


/**
 * Middleware para validar el token JWT y extraer el tenantId.
 */
const authenticateTenant = async (req, res, next) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        console.warn(`🔓 [Auth] Missing or malformed Authorization header. Header exists: ${!!authHeader}`);
        return res.status(401).json({
            error: 'No se proporcionó un token de acceso válido.',
            code: 'AUTH_REQUIRED'
        });
    }

    const token = authHeader.split(' ')[1]?.trim();
    if (!token) {
        console.warn('🔓 [Auth] Token missing in Authorization header');
        return res.status(401).json({
            error: 'No se proporcionó un token de acceso válido.',
            code: 'AUTH_REQUIRED'
        });
    }

    // Diagnostic log for debugging (only in non-production or if special header present)
    if (process.env.NODE_ENV !== 'production' || req.headers['x-debug-auth'] === 'true') {
        console.log(`[Auth] Validating token: ${token.substring(0, 10)}...`);
    }

    const buildAuthError = (error, fallbackCode = 'INVALID_TOKEN') => {
        const message = error?.message || 'Token inválido o expirado.';
        const normalized = String(message).toLowerCase();

        let reason = 'Token inválido o expirado.';
        let code = fallbackCode;

        if (normalized.includes('jwt expired') || normalized.includes('token expired')) {
            reason = 'Token expired';
            code = 'TOKEN_EXPIRED';
        } else if (normalized.includes('invalid signature') || normalized.includes('signature')) {
            reason = 'Invalid signature';
            code = 'INVALID_SIGNATURE';
        } else if (normalized.includes('user not found') || normalized.includes('no user')) {
            reason = 'User not found';
            code = 'USER_NOT_FOUND';
        } else if (normalized.includes('malformed')) {
            reason = 'Malformed token';
            code = 'MALFORMED_TOKEN';
        } else if (normalized.includes('invalid token')) {
            reason = 'Invalid token';
        } else if (normalized.includes('supabase')) {
            reason = message;
            code = 'SUPABASE_TOKEN_INVALID';
        }

        return { reason, code, details: message };
    };

    try {
        const unverified = jwt.decode(token);
        console.log(`[Auth] Token decoded. aud=${unverified?.aud}, tenantId=${unverified?.tenantId}, exp=${unverified?.exp ? new Date(unverified.exp * 1000).toISOString() : 'none'}`);

        // 1. Check if it's a bypass token (must be configured via env var, disabled if not set)
        const BYPASS_TOKEN = process.env.SUPERADMIN_BYPASS_TOKEN;
        if (BYPASS_TOKEN && token === BYPASS_TOKEN) {
            if (process.env.NODE_ENV === 'production') {
                console.error('🚨 BYPASS ADMINISTRATIVO BLOQUEADO: El bypass por token está deshabilitado en producción por seguridad.');
                return res.status(403).json({ error: 'Bypass tokens disabled in production.', code: 'BYPASS_DISABLED_PROD' });
            }
            console.warn('⚠️ SuperAdmin bypass token used (Desarrollo) — audit this access');
            req.tenant = {
                id: 'tenant_superadmin',
                plan: 'ENTERPRISE',
                email: 'admin@alex.io',
                role: 'SUPERADMIN'
            };
            return next();
        }

        // 2. Check if it's a Supabase token
        if (unverified && unverified.aud === 'authenticated' && isSupabaseEnabled) {
            console.log('[Auth] Validating as Supabase token...');
            const { data: { user }, error } = await supabase.auth.getUser(token);
            if (error || !user) {
                console.error('[Auth] Supabase getUser failed:', error?.message || 'no user');
                const detail = error?.message || (!user ? 'User not found' : 'Supabase token rejected');
                throw new Error(`Supabase auth failed: ${detail}`);
            }

            const isAdmin = isConfiguredAdminEmail(user.email);
            req.tenant = {
                id: isAdmin ? 'tenant_superadmin' : user.id, // Use Supabase UUID as immutable tenantId
                plan: user.user_metadata?.plan || (isAdmin ? 'ENTERPRISE' : 'PRO'),
                email: user.email,
                role: isAdmin ? 'SUPERADMIN' : (user.user_metadata?.role || 'OWNER')
            };
            console.log(`[Auth] ✅ Supabase auth OK: tenant=${req.tenant.id}, role=${req.tenant.role}`);
            return next();
        }

        // 2. Fallback to Local JWT
        console.log('[Auth] Validating as local JWT...');
        const decoded = jwt.verify(token, getJwtSecret());

        // Inyectamos el tenant en el request para uso posterior
        req.tenant = {
            id: decoded.tenantId,
            plan: decoded.plan || 'FREE',
            email: decoded.email,
            role: decoded.role || 'USER' // RBAC: USER, ADMIN, OWNER
        };

        console.log(`[Auth] ✅ Local JWT OK: tenant=${req.tenant.id}, role=${req.tenant.role}`);
        next();
    } catch (error) {
        const authError = buildAuthError(error);
        console.error('❌ Auth FAILED:', authError.reason, '| details:', authError.details, '| Token preview:', token?.substring(0, 20));
        return res.status(403).json({
            error: 'Token inválido o expirado.',
            code: authError.code,
            reason: authError.reason,
            details: authError.details
        });
    }
};

/**
 * Middleware para restringir acceso según el rol (RBAC).
 */
const requireRole = (roles) => {
    const allowedRoles = Array.isArray(roles) ? roles : [roles];
    return (req, res, next) => {
        if (!req.tenant || !allowedRoles.includes(req.tenant.role)) {
            return res.status(403).json({
                error: 'No tienes permisos suficientes para realizar esta acción.',
                code: 'FORBIDDEN_ROLE'
            });
        }
        next();
    };
};

/**
 * Middleware para restringir acceso según el plan del tenant.
 */
const requirePlan = (minPlan) => {
    const plans = { 'FREE': 0, 'STARTER': 1, 'PRO': 2, 'ENTERPRISE': 3 };

    return (req, res, next) => {
        const currentPlan = req.tenant?.plan || 'FREE';

        if (plans[currentPlan] < plans[minPlan]) {
            return res.status(403).json({
                error: `Esta función requiere un plan ${minPlan} o superior.`,
                code: 'INSUFFICIENT_PLAN'
            });
        }

        next();
    };
};

module.exports = {
    authenticateTenant,
    requireRole,
    requirePlan,
    getJwtSecret
};

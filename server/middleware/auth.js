const jwt = require('jsonwebtoken');
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('../services/supabaseClient');
const { isConfiguredAdminEmail } = require('../utils/adminConfig');
const { resolveTenantPlan } = require('../utils/planResolver');
const { rolEfectivo } = require('../utils/roleSafeguard');
const { resolveEffectiveTenantId } = require('../utils/teamResolver');
const { TENANT_API_KEY_PREFIX, hashApiKey: hashTenantApiKey } = require('../utils/tenantApiKeyHelper');

const getJwtSecret = () => {
    const secret = process.env.JWT_SECRET;
    if (!secret && process.env.NODE_ENV === 'production') {
        throw new Error('⛔ JWT_SECRET is required in production. Set it in your Render Dashboard environment variables.');
    }
    // SECURITY FIX (ISSUE-014): Warn loudly in non-production environments so
    // developers notice when JWT_SECRET is missing and don't accidentally deploy
    // a staging instance with a public/predictable secret.
    if (!secret) {
        console.warn('⚠️  [SECURITY] JWT_SECRET not set — using insecure dev fallback. NEVER deploy without JWT_SECRET.');
    }
    return secret || 'alex-io-dev-secret-2026';
};

/**
 * Helper: Enrich auth object with White Label data from DB.
 * SECURITY: This is the server-side source of truth for WL status.
 * The frontend must NOT decide branding — only the backend via this lookup.
 */
const enrichWithWhiteLabelData = async (authObj) => {
    if (!isSupabaseEnabled || !authObj.tenantId || authObj.role === 'SUPERADMIN') return;
    try {
        const db = supabaseAdmin || supabase;
        const { data: userData } = await db
            .from('users')
            .select('managed_by_partner_id')
            .eq('id', authObj.tenantId)
            .single();

        if (userData?.managed_by_partner_id) {
            const { data: partner } = await db
                .from('partners')
                .select('id, is_white_label, company_name, white_label_brand_name, white_label_logo_url, logo_url, white_label_brand_color, white_label_primary_color, brand_color, white_label_secondary_color, white_label_support_email')
                .eq('id', userData.managed_by_partner_id)
                .eq('is_white_label', true)
                .single();

            if (partner) {
                authObj.isWhiteLabelUser = true;
                
                // TODO(deprecar): eliminar fallbacks después del período de transición de 2 semanas
                const name = partner.white_label_brand_name || partner.company_name;
                const logo = partner.white_label_logo_url || partner.logo_url;
                const primaryColor = partner.white_label_primary_color || partner.white_label_brand_color || partner.brand_color || '#3B82F6';
                const secondaryColor = partner.white_label_secondary_color || '#1E293B';

                authObj.whiteLabelBrand = {
                    partnerId: partner.id,
                    brandName: name,
                    logoUrl: logo,
                    primaryColor: primaryColor,
                    secondaryColor: secondaryColor,
                    supportEmail: partner.white_label_support_email
                };
            }
        }
    } catch (err) {
        // SECURITY: Fail open for WL enrichment only — user still gets authenticated
        console.warn('[Auth] WL enrichment failed (non-blocking):', err.message);
    }
};

/**
 * Helper: Enrich auth object with "Modo Closer" (2 sep 2026) -- tenants
 * que solo conectan su propia línea de WhatsApp y mandan campañas, sin
 * acceso funcional al resto del dashboard (CRM, RAG, etc. -- ver
 * SaasDashboard.jsx's CLOSER_ALLOWED_TABS). Se resuelve en VIVO en cada
 * request (no embebido en el JWT) a propósito -- mismo criterio ya
 * aplicado a hasAddon()/resolveTenantPlan() (sección 27/48 de CLAUDE.md):
 * un flag cacheado en el JWT queda desactualizado hasta el próximo login
 * si el SuperAdmin lo prende/apaga en caliente.
 */
const enrichWithCloserMode = async (authObj) => {
    authObj.closerMode = false;
    if (!isSupabaseEnabled || !authObj.tenantId || authObj.role === 'SUPERADMIN') return;
    try {
        const db = supabaseAdmin || supabase;
        const { data } = await db
            .from('business_settings')
            .select('closer_mode_enabled')
            .eq('tenant_id', authObj.tenantId)
            .maybeSingle();
        authObj.closerMode = !!data?.closer_mode_enabled;
    } catch (err) {
        // Fail-safe a false -- un error transitorio de lectura nunca debe
        // bloquear a un tenant normal mostrándole el dashboard restringido.
        console.warn('[Auth] Closer mode enrichment failed (non-blocking):', err.message);
    }
};

/**
 * Middleware para validar el token JWT y extraer el tenantId.
 * Populates req.auth (new unified contract) and req.tenant (legacy alias).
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
        console.warn('🔓 [Auth] Credencial ausente en header Authorization');
        return res.status(401).json({
            error: 'No se proporcionó un token de acceso válido.',
            code: 'AUTH_REQUIRED'
        });
    }

    // Diagnostic log for debugging (only in non-production)
    if (process.env.NODE_ENV !== 'production') {
        console.log('[Auth] Validando credenciales de acceso');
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

    /**
     * Helper: Populate both req.auth (new) and req.tenant (legacy) from a common source.
     * SECURITY: req.auth is the canonical contract; req.tenant is a backwards-compatible alias.
     */
    const setAuthContext = async (source) => {
        // Build the unified auth object
        req.auth = {
            tenantId: source.id,
            email: source.email,
            role: source.role,
            plan: source.plan,
            isWhiteLabelUser: false,
            whiteLabelBrand: null,
            // Multi-usuario por tenant (ver CLAUDE.md): true si esta sesión
            // pertenece a un miembro de equipo invitado, no al dueño real de
            // la cuenta -- req.auth.tenantId ya apunta al tenant del dueño
            // (resuelto por resolveEffectiveTenantId), este flag es solo
            // para gating (Facturación/gestión de equipo, dueño únicamente).
            isTeamMember: !!source.isTeamMember
        };

        // Enrich with WL data from DB (server-side source of truth)
        await enrichWithWhiteLabelData(req.auth);
        await enrichWithCloserMode(req.auth);

        // Legacy alias — existing code usa req.tenant.id, req.tenant.role, etc.
        req.tenant = {
            id: req.auth.tenantId,
            plan: req.auth.plan,
            email: req.auth.email,
            role: req.auth.role,
            isWhiteLabelUser: req.auth.isWhiteLabelUser,
            isTeamMember: req.auth.isTeamMember,
            closerMode: req.auth.closerMode
        };
    };

    // API key de cuenta completa (ver utils/tenantApiKeyHelper.js /
    // sql/74_TENANT_API_KEYS.sql) -- mismo alcance que la sesión normal
    // del dueño del tenant. Autogestionada por el propio tenant (ver
    // routes/saas/apiKeysRoutes.js) para dársela a un agente externo
    // (ej. su Claude) en vez de compartir su sesión. Chequeo por prefijo
    // ANTES de intentar decodificar como JWT -- nunca comparte forma con
    // un JWT real, así que esto no puede confundirse con los otros 3
    // caminos de abajo.
    if (token.startsWith(TENANT_API_KEY_PREFIX)) {
        try {
            const keyHash = hashTenantApiKey(token);
            const db = supabaseAdmin || supabase;
            const { data: keyRow, error: keyErr } = await db
                .from('tenant_api_keys')
                .select('id, tenant_id, active')
                .eq('key_hash', keyHash)
                .maybeSingle();

            if (keyErr || !keyRow || !keyRow.active) {
                console.warn('🔓 [Auth] API key de tenant inválida o revocada.');
                return res.status(401).json({ error: 'API key inválida o revocada.', code: 'INVALID_API_KEY' });
            }

            const realPlan = await resolveTenantPlan(db, keyRow.tenant_id, false);
            const { data: userRow } = await db.from('users').select('email').eq('id', keyRow.tenant_id).maybeSingle();
            await setAuthContext({ id: keyRow.tenant_id, plan: realPlan, email: userRow?.email || null, role: 'OWNER', isTeamMember: false });
            req.auth.viaApiKey = true;
            req.tenant.viaApiKey = true;

            // Fire-and-forget -- no bloquea el request por esto.
            db.from('tenant_api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRow.id).then(() => {}).catch(() => {});

            return next();
        } catch (err) {
            console.error('[Auth] Error verificando tenant API key:', err.message);
            return res.status(500).json({ error: 'Error interno de autenticación.', code: 'INTERNAL_ERROR' });
        }
    }

    try {
        const unverified = jwt.decode(token);
        if (process.env.NODE_ENV !== 'production') {
            console.log(`[Auth] Payload decodificado. aud=${unverified?.aud}, tenantId=${unverified?.tenantId}, exp=${unverified?.exp ? new Date(unverified.exp * 1000).toISOString() : 'none'}`);
        }

        // 1. Check if it's a bypass token (must be configured via env var, disabled if not set)
        const BYPASS_TOKEN = process.env.SUPERADMIN_BYPASS_TOKEN;
        if (BYPASS_TOKEN && token === BYPASS_TOKEN) {
            if (process.env.NODE_ENV === 'production') {
                console.error('🚨 BYPASS ADMINISTRATIVO BLOQUEADO: El bypass por token está deshabilitado en producción por seguridad.');
                return res.status(403).json({ error: 'Bypass tokens disabled in production.', code: 'BYPASS_DISABLED_PROD' });
            }
            console.warn('⚠️ SuperAdmin bypass token used (Desarrollo) — audit this access');
            await setAuthContext({
                id: 'tenant_superadmin',
                plan: 'ENTERPRISE',
                email: 'admin@alex.io',
                role: 'SUPERADMIN'
            });
            return next();
        }

        // 2. Check if it's a Supabase token
        if (unverified && unverified.aud === 'authenticated' && isSupabaseEnabled) {
            console.log('[Auth] Validando credencial Supabase...');
            const { data: { user }, error } = await supabase.auth.getUser(token);
            if (error || !user) {
                console.error('[Auth] Supabase getUser failed:', error?.message || 'no user');
                const detail = error?.message || (!user ? 'User not found' : 'Supabase token rejected');
                throw new Error(`Supabase auth failed: ${detail}`);
            }

            const isAdmin = isConfiguredAdminEmail(user.email);
            // Multi-usuario por tenant: si `user.id` es un miembro de
            // equipo invitado (fila activa en team_members), su tenant real
            // es el del dueño que lo invitó, no su propio auth.users.id --
            // ver server/utils/teamResolver.js. El admin configurado nunca
            // pasa por esto (siempre 'tenant_superadmin').
            const { tenantId, isTeamMember } = isAdmin
                ? { tenantId: 'tenant_superadmin', isTeamMember: false }
                : await resolveEffectiveTenantId(supabaseAdmin || supabase, user.id);
            // Plan real desde public.users, no desde user_metadata (que
            // SuperAdmin nunca actualiza -- ver server/utils/planResolver.js
            // para el hallazgo completo del 13 julio 2026).
            const realPlan = await resolveTenantPlan(supabaseAdmin || supabase, tenantId, isAdmin);
            await setAuthContext({
                id: tenantId,
                plan: realPlan,
                email: user.email,
                role: rolEfectivo(user.user_metadata?.role, isAdmin),
                isTeamMember
            });
            // 14 julio 2026 (auditoría Codex): logs de diagnóstico por-request
            // solo en no-producción, igual que el resto de este archivo --
            // en producción no aportan nada y son ruido/volumen en cada request.
            if (process.env.NODE_ENV !== 'production') {
                console.log(`[Auth] ✅ Supabase auth OK: tenant=${req.auth.tenantId}, role=${req.auth.role}, wl=${req.auth.isWhiteLabelUser}`);
            }
            return next();
        }

        // 3. Fallback to Local JWT
        if (process.env.NODE_ENV !== 'production') {
            console.log('[Auth] Validando JWT local...');
        }
        const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });

        // 3 oct 2026: hallazgo crítico confirmado por 2 agentes de auditoría
        // independientes (investigación de integración con Puentes Globales)
        // -- el JWT de alumno (role:'STUDENT', ver routes/studentAuth.js/
        // interviewCoachAuth.js) se firma con el MISMO JWT_SECRET que el de
        // negocio, y esta rama nunca rechazaba ese rol -- un token de alumno
        // pasaba authenticateTenant como si fuera el dueño del tenant,
        // habilitando /api/saas/* (bots, leads, mensajes, broadcast) con solo
        // loguearse como alumno. middleware/studentAuth.js (authenticateStudent)
        // es el único gate pensado para ese rol -- nunca debe llegar hasta acá.
        if (decoded.role === 'STUDENT') {
            console.error('🚨 [SECURITY] Token de alumno (role: STUDENT) usado contra authenticateTenant -- rechazado.');
            return res.status(403).json({
                error: 'Este token no es válido para esta operación.',
                code: 'STUDENT_TOKEN_NOT_ALLOWED'
            });
        }

        // 22 agosto 2026: igual que el camino B (Supabase Auth, arriba) --
        // `decoded.plan` es una FOTO tomada al momento de emitir este JWT
        // (buildToken() en index.js), no se actualiza sola. Si SuperAdmin
        // sube de plan a un tenant DESPUÉS de que ya inició sesión, el
        // token sigue diciendo el plan viejo hasta por 24hs -- causaba que
        // gates que leen req.tenant.plan directo (ej. /my-connectors,
        // isChannelAllowedForPlan) siguieran mostrando el candado aunque
        // el plan real ya hubiera cambiado. Mismo bug de fondo ya arreglado
        // puntualmente para hasAddon() (sección 48) -- acá se arregla en la
        // fuente para que ningún gate futuro herede el mismo problema.
        const realPlan = await resolveTenantPlan(supabaseAdmin || supabase, decoded.tenantId, decoded.role === 'SUPERADMIN');

        // 21 octubre 2026: mismo problema de fondo que el plan de arriba,
        // pero para membresía de equipo (sección 104/146 de CLAUDE.md) --
        // `decoded.isTeamMember` es una FOTO tomada al loguearse, válida
        // hasta 24hs. Si el dueño revoca al miembro DESPUÉS de que ya inició
        // sesión, el token seguía diciendo "activo" hasta que expirara solo.
        // Con `decoded.userId` (el auth.users.id real de quien se logueó,
        // agregado en esta misma sesión -- ver buildToken() en index.js) se
        // puede re-chequear en vivo contra `team_members`, igual que ya hace
        // el camino de Supabase Auth (arriba) en cada request. Tokens viejos
        // emitidos ANTES de este cambio no tienen `userId` -- se dejan con
        // el comportamiento de siempre (sin romper sesiones ya activas),
        // expiran solos dentro de 24hs.
        let effectiveTeamMember = !!decoded.isTeamMember;
        if (decoded.isTeamMember && decoded.userId) {
            try {
                const liveCheck = await resolveEffectiveTenantId(supabaseAdmin || supabase, decoded.userId);
                if (!liveCheck.isTeamMember || liveCheck.tenantId !== decoded.tenantId) {
                    console.warn(`[Auth] Token de miembro de equipo (${decoded.userId}) ya no es válido (revocado o reasignado) -- sesión rechazada.`);
                    return res.status(401).json({ error: 'Tu acceso a este equipo fue revocado. Iniciá sesión de nuevo.', code: 'TEAM_ACCESS_REVOKED' });
                }
                effectiveTeamMember = true;
            } catch (err) {
                // Fail-safe: ante un error de la consulta, no se bloquea la
                // sesión (mismo criterio que resolveEffectiveTenantId usa
                // internamente) -- se sigue confiando en el valor del token.
                console.warn('[Auth] No se pudo re-verificar team_members en vivo, usando el valor del token:', err.message);
            }
        }

        await setAuthContext({
            id: decoded.tenantId,
            plan: realPlan,
            email: decoded.email,
            role: decoded.role || 'USER',
            isTeamMember: effectiveTeamMember
        });

        if (process.env.NODE_ENV !== 'production') {
            console.log(`[Auth] ✅ Local JWT OK: tenant=${req.auth.tenantId}, role=${req.auth.role}, wl=${req.auth.isWhiteLabelUser}`);
        }
        next();
    } catch (error) {
        const authError = buildAuthError(error);
        console.error('❌ Auth FAILED:', authError.reason, '| Token preview: [REDACTED]');
        return res.status(403).json({
            error: 'Token inválido o expirado.',
            code: authError.code,
            reason: authError.reason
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
        // .toUpperCase() + `?? -1`: un plan desconocido o en otro casing
        // (ej. filas viejas en minúscula, ver planResolver.js) no debe
        // colar silenciosamente -- `plans[currentPlan] < plans[minPlan]`
        // con un valor undefined da SIEMPRE `false` en JS (NaN compara
        // falso), lo que dejaba pasar a cualquiera con un plan no
        // reconocido en vez de bloquearlo. Sin uso real en el código hoy
        // (nadie llama requirePlan()), corregido preventivamente.
        const currentPlan = (req.tenant?.plan || 'FREE').toUpperCase();
        const currentLevel = plans[currentPlan] ?? -1;

        if (currentLevel < plans[minPlan]) {
            return res.status(403).json({
                error: `Esta función requiere un plan ${minPlan} o superior.`,
                code: 'INSUFFICIENT_PLAN'
            });
        }

        next();
    };
};

/**
 * Multi-usuario por tenant: restringe una ruta al dueño real de la cuenta,
 * bloqueando a los miembros de equipo invitados (isTeamMember=true) --
 * usado en Facturación y en la propia gestión del equipo (invitar/revocar).
 * Distinto de requireRole(): ese es el eje "tipo de cuenta global"
 * (OWNER/PARTNER/SUPERADMIN), este es "¿es el dueño de ESTE tenant?".
 */
const requireTenantOwner = (req, res, next) => {
    if (req.tenant?.isTeamMember) {
        return res.status(403).json({
            error: 'Solo el dueño de la cuenta puede hacer esto.',
            code: 'OWNER_ONLY'
        });
    }
    next();
};

module.exports = {
    authenticateTenant,
    requireRole,
    requirePlan,
    requireTenantOwner,
    getJwtSecret
};

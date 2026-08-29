/**
 * Zernio Connect Admin -- endpoint autenticado usado desde el dashboard SaaS
 * para arrancar la conexión de WhatsApp/Instagram/Facebook vía Zernio.
 *
 * Requiere authenticateTenant (JWT de sesión). Gateado a PRO/ENTERPRISE
 * (planChannelGate.js, tier 2) -- mismo nivel que Discord/Telegram/Email.
 */
const express = require('express');
const router = express.Router();

const { supabase, supabaseAdmin } = require('../../services/supabaseClient');
const { isChannelAllowedForPlan } = require('../../utils/planChannelGate');
const {
    createOAuthState,
    ensureZernioProfile,
    getZernioApiKey,
    getZernioAuthorizationUrl
} = require('../../utils/zernioConnect');

const isDev = process.env.NODE_ENV !== 'production';
const safeError = (err, fallback = 'Error interno del servidor') => (isDev ? (err?.message || fallback) : fallback);

const VALID_PLATFORMS = ['whatsapp', 'instagram', 'facebook'];

// ══════════════════════════════════════════════════════════════
// POST /api/saas/zernio/oauth/start
// ══════════════════════════════════════════════════════════════
router.post('/oauth/start', async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

        if (!isChannelAllowedForPlan('zernio', req.tenant?.plan)) {
            return res.status(403).json({
                error: 'Este canal requiere plan Pro o superior. Actualizá tu plan en alexio.online para activarlo.',
                code: 'INSUFFICIENT_PLAN'
            });
        }

        const { instanceId, platform, onboarding, returnTo } = req.body || {};
        if (!instanceId) return res.status(400).json({ error: 'instanceId es requerido' });
        if (!VALID_PLATFORMS.includes(platform)) {
            return res.status(400).json({ error: `platform debe ser uno de: ${VALID_PLATFORMS.join(', ')}` });
        }

        if (!getZernioApiKey()) {
            return res.status(500).json({
                error: 'Zernio no está configurado en el servidor (falta ZERNIO_API_KEY).',
                code: 'ZERNIO_API_KEY_MISSING'
            });
        }

        const db = supabaseAdmin || supabase;

        // Verificar pertenencia de la instancia ANTES de tocar nada, mismo
        // criterio que ghlOAuth.js/manychatOAuth.js.
        const { data: ownedSession, error: ownershipError } = await db
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('instance_id', instanceId)
            .eq('tenant_id', tenantId)
            .maybeSingle();

        if (ownershipError || !ownedSession) {
            return res.status(404).json({ error: 'Instancia no encontrada' });
        }

        const profileId = await ensureZernioProfile(db, tenantId);

        const state = createOAuthState({
            tenantId,
            instanceId,
            platform,
            email: req.tenant.email,
            returnTo: returnTo || '/?zernio=success'
        });

        const authorizationUrl = await getZernioAuthorizationUrl({ req, profileId, platform, state, onboarding });

        res.json({ authorizationUrl });
    } catch (err) {
        const detail = err.response?.data?.error || err.response?.data?.message || err.message;
        console.error('[ZERNIO-ADMIN] POST /oauth/start error:', detail);
        res.status(500).json({ error: 'Error al iniciar la conexión con Zernio', detail: safeError(err, detail) });
    }
});

module.exports = router;

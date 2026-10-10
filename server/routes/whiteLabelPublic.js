const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { createClient } = require('@supabase/supabase-js');
const { redis, isRedisEnabled } = require('../services/redisService');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY);

function normalizeHostname(raw) {
    return (raw || '')
        .replace(/^https?:\/\//,'').replace(/^www\./,'')
        .replace(/\/$/,'').toLowerCase().trim();
}

// Rate limiter for this specific endpoint (30 reqs per hour per IP)
const sensitiveLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 30,
    message: { error: 'Too many requests, please try again later.' },
    standardHeaders: true,
    legacyHeaders: false,
});

router.get('/api/saas/white-label-config', sensitiveLimiter, async (req, res) => {
    try {
        let agency = req.query.agency;
        let token = null;

        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            token = authHeader.split(' ')[1]?.trim();
        }

        // 1. Authenticated flow (Client requesting branding for their dashboard)
        // SECURITY NOTE (auditoría 43277ea, bug #1): este jwt.verify() usa el
        // mismo JWT_SECRET que authenticateTenant, sin filtrar role:'STUDENT'
        // -- un JWT de alumno (tenantId = tenant_id real del negocio) pasa
        // igual. Revisado y aceptado: esta ruta solo devuelve branding de
        // White Label (nombre/logo/colores/email de soporte), nunca datos de
        // negocio -- y la rama 2 (abajo) ya expone exactamente los mismos
        // datos sin ningún token, por dominio/slug. No hay nada sensible que
        // filtrar acá, no se requiere el mismo rechazo que en index.js/auth.js.
        if (token) {
            try {
                const jwt = require('jsonwebtoken');
                const { getJwtSecret } = require('../middleware/auth');
                let decoded = null;
                try {
                    decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
                } catch (jwtErr) {
                    // Try Supabase token
                    const { supabase: dbClient, isSupabaseEnabled } = require('../services/supabaseClient');
                    if (isSupabaseEnabled && dbClient) {
                        const { data: { user } } = await dbClient.auth.getUser(token);
                        if (user) {
                            decoded = { tenantId: user.id };
                        }
                    }
                }

                if (decoded && decoded.tenantId) {
                    const { data: userData } = await supabase
                        .from('users')
                        .select('managed_by_partner_id')
                        .eq('id', decoded.tenantId)
                        .single();

                    if (userData?.managed_by_partner_id) {
                        const { data: partner } = await supabase
                            .from('partners')
                            .select('id, is_white_label, company_name, referral_slug, white_label_brand_name, white_label_logo_url, logo_url, white_label_brand_color, white_label_primary_color, brand_color, white_label_secondary_color, white_label_support_email')
                            .eq('id', userData.managed_by_partner_id)
                            .single();

                        if (partner && partner.is_white_label) {
                            const name = partner.white_label_brand_name || partner.company_name;
                            const logo = partner.white_label_logo_url || partner.logo_url;
                            const primaryColor = partner.white_label_primary_color || partner.white_label_brand_color || partner.brand_color || '#3B82F6';
                            const secondaryColor = partner.white_label_secondary_color || '#1E293B';
                            const supportEmail = partner.white_label_support_email || '';

                            return res.json({
                                isWhiteLabel: true,
                                agency_id: partner.id,
                                partnerId: partner.id,
                                partner_id: partner.id,
                                brand_name: name,
                                logo_url: logo,
                                brand_color: primaryColor,
                                primaryColor: primaryColor, // fallback flat
                                brand: {
                                    name: name,
                                    logoUrl: logo,
                                    primaryColor: primaryColor,
                                    secondaryColor: secondaryColor,
                                    supportEmail: supportEmail
                                },
                                partner: {
                                    id: partner.id,
                                    name: partner.company_name,
                                    slug: partner.referral_slug
                                }
                            });
                        }
                    }
                }
            } catch (authResolveErr) {
                console.error('[WL config auth resolve error]', authResolveErr.message);
            }
        }

        // 2. Anonymous/Public resolution by Domain or Slug
        let agencySource = agency;
        if (!agencySource || typeof agencySource !== 'string') {
            agencySource = req.hostname || req.headers.host;
        }
        if (!agencySource) {
            return res.status(400).json({ error: 'Agency slug or active token is required' });
        }

        const normalizedAgency = normalizeHostname(agencySource);

        const cacheKey = `wl_config:${normalizedAgency}`;

        // Check Redis Cache
        if (isRedisEnabled && redis) {
            try {
                const cached = await redis.get(cacheKey);
                if (cached) {
                    return res.json(JSON.parse(cached));
                }
            } catch (redisErr) {
                console.warn('[Redis] Cache read error for wl_config:', redisErr.message);
            }
        }

        // Query Supabase matching referral_slug or custom_domain
        const { data, error } = await supabase
            .from('partners')
            .select('id, is_white_label, company_name, referral_slug, white_label_brand_name, white_label_logo_url, logo_url, white_label_brand_color, white_label_primary_color, brand_color, white_label_secondary_color, white_label_support_email')
            .or(`custom_domain.ilike.${normalizedAgency},referral_slug.ilike.${normalizedAgency}`)
            .limit(1)
            .maybeSingle();

        if (error || !data || !data.is_white_label) {
            // Not found or not a white label agency — fail gracefully
            const notFoundResponse = { isWhiteLabel: false };
            
            // Cache "not found" state for 1 minute
            if (isRedisEnabled && redis) {
                redis.set(cacheKey, JSON.stringify(notFoundResponse), 'EX', 60).catch(() => {});
            }

            return res.json(notFoundResponse);
        }

        const name = data.white_label_brand_name || data.company_name;
        const logo = data.white_label_logo_url || data.logo_url;
        const primaryColor = data.white_label_primary_color || data.white_label_brand_color || data.brand_color || '#3B82F6';
        const secondaryColor = data.white_label_secondary_color || '#1E293B';
        const supportEmail = data.white_label_support_email || '';

        const responseData = {
            isWhiteLabel: true,
            agency_id: data.id,
            partnerId: data.id,
            partner_id: data.id,
            brand_name: name,
            logo_url: logo,
            brand_color: primaryColor,
            primaryColor: primaryColor, // fallback flat
            brand: {
                name: name,
                logoUrl: logo,
                primaryColor: primaryColor,
                secondaryColor: secondaryColor,
                supportEmail: supportEmail
            },
            partner: {
                id: data.id,
                name: data.company_name,
                slug: data.referral_slug
            }
        };

        // Save to Redis Cache (TTL 5 minutes)
        if (isRedisEnabled && redis) {
            redis.set(cacheKey, JSON.stringify(responseData), 'EX', 300).catch(() => {});
        }

        return res.json(responseData);

    } catch (e) {
        console.error('[WhiteLabel Config Error]', e.message);
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { createClient } = require('@supabase/supabase-js');
const { redis, isRedisEnabled } = require('../services/redisService');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY);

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
        const { agency } = req.query;

        if (!agency || typeof agency !== 'string') {
            return res.status(400).json({ error: 'Agency slug is required' });
        }

        const cacheKey = `wl_config:${agency}`;

        // 1. Check Redis Cache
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

        // 2. Query Supabase
        const { data, error } = await supabase
            .from('partners')
            .select('is_white_label, white_label_brand_name, white_label_logo_url, white_label_brand_color')
            .eq('referral_slug', agency)
            .single();

        if (error || !data || !data.is_white_label) {
            // Not found or not a white label agency
            // Fail gracefully with 200 OK
            const notFoundResponse = { isWhiteLabel: false };
            
            // Cache the "not found" state for 1 minute to prevent DB spam for invalid slugs
            if (isRedisEnabled && redis) {
                redis.set(cacheKey, JSON.stringify(notFoundResponse), 'EX', 60).catch(() => {});
            }

            return res.json(notFoundResponse);
        }

        const responseData = {
            isWhiteLabel: true,
            brand_name: data.white_label_brand_name,
            logo_url: data.white_label_logo_url,
            brand_color: data.white_label_brand_color || '#3B82F6'
        };

        // 3. Save to Redis Cache (TTL 5 minutes = 300s)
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

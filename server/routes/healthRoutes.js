const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const { redis } = require('../services/redisService');

// GET /health — liveness (liviano, Render lo llama cada 30s)
router.get('/', (req, res) => {
    res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

// GET /health/ready — readiness (verifica dependencias con latencia y métricas)
router.get('/ready', async (req, res) => {
    const start = Date.now();
    const checks = {};
    let status = 'ok';

    // Supabase con latencia
    try {
        const t = Date.now();
        await Promise.race([
            supabase.from('users').select('id').limit(1),
            new Promise((_, r) =>
                setTimeout(() => r(new Error('timeout')), 2000)
            )
        ]);
        checks.supabase = { status: 'ok', latency_ms: Date.now() - t };
    } catch (e) {
        checks.supabase = { status: 'error', error: e.message };
        status = 'degraded';
    }

    // Redis con latencia
    try {
        if (redis) {
            const t = Date.now();
            const pong = await redis.ping();
            if (pong === 'PONG') {
                checks.redis = { status: 'ok', latency_ms: Date.now() - t };
            } else {
                checks.redis = { status: 'error', error: `Unexpected response: ${pong}` };
                status = 'degraded';
            }
        } else {
            checks.redis = { status: 'disabled' };
        }
    } catch (e) {
        checks.redis = { status: 'error', error: e.message };
        status = 'degraded';
    }

    // Memoria del proceso
    const mem = process.memoryUsage();
    checks.memory = {
        heapUsed_mb: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotal_mb: Math.round(mem.heapTotal / 1024 / 1024),
        rss_mb: Math.round(mem.rss / 1024 / 1024),
    };

    res.status(status === 'ok' ? 200 : 503).json({
        status,
        checks,
        uptime_s: Math.round(process.uptime()),
        response_ms: Date.now() - start,
        version: process.env.npm_package_version || '5.0.0',
        env: process.env.NODE_ENV || 'production',
    });
});

module.exports = router;

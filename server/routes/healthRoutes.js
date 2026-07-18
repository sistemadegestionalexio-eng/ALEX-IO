const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const { redis } = require('../services/redisService');
// 14 julio 2026 (auditoría Codex): el health check no verificaba las colas
// Bull -- si Redis/Bull se cae, /health/ready seguía respondiendo "ok"
// mientras las campañas de broadcast quedaban trabadas en silencio.
const { campaignQueue } = (() => { try { return require('../services/campaignQueueService'); } catch (e) { return { campaignQueue: null }; } })();

// GET /health — liveness (liviano, Render lo llama cada 30s)
router.get('/', (req, res) => {
    res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

// GET /health/ready and /health/detailed — readiness (verifica dependencias con latencia y métricas)
router.get(['/ready', '/detailed'], async (req, res) => {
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

    // Bull queue de campañas
    try {
        if (campaignQueue) {
            const t = Date.now();
            await Promise.race([
                campaignQueue.isReady(),
                new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 2000))
            ]);
            checks.campaignQueue = { status: 'ok', latency_ms: Date.now() - t };
        } else {
            checks.campaignQueue = { status: 'disabled' };
        }
    } catch (e) {
        checks.campaignQueue = { status: 'error', error: e.message };
        status = 'degraded';
    }

    // Memoria del proceso
    const mem = process.memoryUsage();
    checks.memory = {
        heapUsed_mb: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotal_mb: Math.round(mem.heapTotal / 1024 / 1024),
        rss_mb: Math.round(mem.rss / 1024 / 1024),
    };

    // Bots activos
    let bots = { active: 0, total: 0 };
    try {
        const [{ count: total }, { count: active }] = await Promise.all([
            supabase.from('bots').select('*', { count: 'exact', head: true }),
            supabase.from('bots').select('*', { count: 'exact', head: true }).eq('status', 'active')
        ]);
        bots = { active: active || 0, total: total || 0 };
    } catch (e) {
        // Fallback o ignorar si la estructura difiere
    }

    res.status(status === 'ok' ? 200 : 503).json({
        status,
        checks,
        memory: checks.memory,
        bots,
        uptime_s: Math.round(process.uptime()),
        uptime_seconds: Math.round(process.uptime()),
        response_ms: Date.now() - start,
        version: process.env.npm_package_version || '5.0.0',
        env: process.env.NODE_ENV || 'production',
        // 18 julio 2026: visibilidad para el despliegue híbrido Render+DO --
        // sin esto, no había forma de confirmar desde afuera qué instancia
        // respondió, si es la principal o el standby, ni en qué worker.
        worker_id: process.env.WORKER_ID || 'unset',
        process_role: (process.env.PROCESS_ROLE || 'primary').toLowerCase(),
        hostname: require('os').hostname(),
    });
});

module.exports = router;

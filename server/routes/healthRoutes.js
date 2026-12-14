const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const { redis } = require('../services/redisService');
// 14 julio 2026 (auditoría Codex): el health check no verificaba las colas
// Bull -- si Redis/Bull se cae, /health/ready seguía respondiendo "ok"
// mientras las campañas de broadcast quedaban trabadas en silencio.
const { campaignQueue } = (() => { try { return require('../services/campaignQueueService'); } catch (e) { return { campaignQueue: null }; } })();

// GET /health — liveness (liviano, Render lo llama cada 30s)
router.get('/', async (req, res) => {
    // 13 dic 2026: agrega `db` SIN cambiar el status. `/health` es liveness
    // (Render reinicia si falla), así que un timeout de base no puede tumbarlo
    // -- pero sí tiene que informarse: el 13 dic la base no respondía y este
    // endpoint decía "ok", así que nos enteramos por el cliente.
    let db = false;
    try {
        const { supabase, isSupabaseEnabled } = require('../services/supabaseClient');
        if (isSupabaseEnabled && supabase) {
            const ping = supabase.from('business_settings').select('tenant_id').limit(1);
            const timeout = new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('timeout')), 3000));
            const { error } = await Promise.race([ping, timeout]);
            db = !error;
        }
    } catch (_) {
        db = false;
    }
    res.json({ status: 'ok', uptime: Math.round(process.uptime()), db });
});

// GET /health/version — pedido 4 del dueño (12 dic 2026): un 200 en /health
// no dice qué versión está corriendo de verdad (puede ser un proceso viejo
// que sigue vivo con el mismo contenedor). El deploy a staging
// (deploy-staging.yml) usa este endpoint para comparar el commit
// REALMENTE en ejecución contra el que se acaba de desplegar (GITHUB_SHA),
// en vez de un curl a ciegas. Público (no son datos sensibles, solo un
// hash de git) -- se setea GIT_COMMIT en el deploy (ver deploy-staging.yml,
// paso SSH) antes de levantar el contenedor.
router.get('/version', (req, res) => {
    res.json({ commit: process.env.GIT_COMMIT || process.env.RENDER_GIT_COMMIT || 'unknown' });
});

// Lógica real de readiness, compartida por 2 caminos de auth distintos:
// esta ruta pública (protegida por ADMIN_HEALTH_TOKEN, pensada para
// monitoreo externo -- UptimeRobot, curl manual, etc.) y
// GET /api/admin/health (protegida por JWT+SUPERADMIN, para el panel de
// SuperAdmin -- ver adminRoutes.js). Extraída como función reusable en vez
// de duplicar los 5 checks en 2 archivos, que se hubieran desincronizado
// con el próximo chequeo que se agregue.
async function buildHealthDetail() {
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

    return {
        httpStatus: status === 'ok' ? 200 : 503,
        body: {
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
        },
    };
}

// GET /health/ready and /health/detailed — readiness pública, para
// monitoreo externo (protegida por ADMIN_HEALTH_TOKEN -- ver comentario
// de buildHealthDetail() arriba). `/health` (liveness simple) sigue
// 100% público -- solo se protegen estas 2 con detalle operativo real.
router.get(['/ready', '/detailed'], async (req, res) => {
    const expectedToken = process.env.ADMIN_HEALTH_TOKEN;
    if (expectedToken) {
        const provided = req.headers['x-admin-health-token'];
        if (provided !== expectedToken) {
            return res.status(401).json({ error: 'Unauthorized' });
        }
    } else if (process.env.NODE_ENV === 'production') {
        // No debería pasar nunca -- envValidator.js exige esta variable al
        // arrancar en producción -- pero fail-closed real por si acaso.
        return res.status(503).json({ error: 'ADMIN_HEALTH_TOKEN no configurada' });
    } else {
        console.warn('⚠️ [Health] ADMIN_HEALTH_TOKEN no configurada -- /health/ready y /health/detailed sin protección (solo fuera de producción).');
    }

    const { httpStatus, body } = await buildHealthDetail();
    res.status(httpStatus).json(body);
});

module.exports = router;
module.exports.buildHealthDetail = buildHealthDetail;

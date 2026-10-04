/**
 * server/middleware/engineApiKeyAuth.js
 *
 * Autenticación de la "API motor" (ver plan en elegant-pondering-babbage.md)
 * -- server-to-server, nunca un navegador: sin CORS, sin JWT, sin cookies.
 * `Authorization: Bearer <api_key>`, hasheada con HMAC (nunca texto
 * plano, ver utils/engineApiKeyHelper.js). Hasta 2 claves activas por
 * tenant para poder rotar sin downtime.
 *
 * Rate limit por API key (no por IP) -- Redis-backed vía
 * incrementRateLimitCounter(), mismo mecanismo ya usado para el widget
 * público (sección 130 de CLAUDE.md) y por el mismo motivo: con 2+
 * workers reales corriendo, un limiter en memoria de un solo proceso se
 * puede esquivar pegándole a otro worker.
 */
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { hashApiKey } = require('../utils/engineApiKeyHelper');
const { incrementRateLimitCounter } = require('../services/redisService');

const db = () => supabaseAdmin || supabase;

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = parseInt(process.env.ENGINE_API_RATE_LIMIT_PER_MIN || '60', 10);

async function authenticateEngineApiKey(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const plainKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

    if (!plainKey) {
        return res.status(401).json({ error: 'Falta la API key.', code: 'UNAUTHORIZED' });
    }

    try {
        const keyHash = hashApiKey(plainKey);
        const { data: keyRow, error } = await db()
            .from('engine_api_keys')
            .select('id, tenant_id, active')
            .eq('key_hash', keyHash)
            .maybeSingle();

        if (error) throw error;
        if (!keyRow || !keyRow.active) {
            return res.status(401).json({ error: 'API key inválida o revocada.', code: 'UNAUTHORIZED' });
        }

        req.engineTenant = { id: keyRow.tenant_id, apiKeyId: keyRow.id };

        // Fire-and-forget -- no bloquea el request por esto.
        db().from('engine_api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRow.id)
            .then(() => {}).catch(() => {});

        next();
    } catch (err) {
        console.error('[EngineApiKeyAuth] Error verificando la API key:', err.message);
        res.status(500).json({ error: 'Error interno de autenticación.', code: 'INTERNAL_ERROR' });
    }
}

/**
 * Debe montarse DESPUÉS de authenticateEngineApiKey -- usa
 * req.engineTenant.apiKeyId como clave del contador, no la IP (varios
 * tenants de Puentes Globales pueden compartir la misma IP de salida si
 * su backend pega desde un solo servidor).
 */
async function engineRateLimiter(req, res, next) {
    try {
        const key = `engine_rate:${req.engineTenant.apiKeyId}`;
        const count = await incrementRateLimitCounter(key, RATE_LIMIT_WINDOW_MS);
        if (count > RATE_LIMIT_MAX) {
            return res.status(429).json({ error: 'Demasiados requests. Esperá un momento.', code: 'RATE_LIMITED' });
        }
        next();
    } catch (err) {
        // Fail-open a propósito, mismo criterio que incrementRateLimitCounter:
        // un rate limiter degradado es riesgo de abuso, no de datos.
        console.warn('[EngineApiKeyAuth] Rate limiter falló, dejando pasar:', err.message);
        next();
    }
}

module.exports = { authenticateEngineApiKey, engineRateLimiter };

/**
 * server/services/redisService.js
 *
 * Redis client with production-grade enforcement.
 * In production (NODE_ENV=production), Redis is MANDATORY — the process will
 * log a critical warning and degrade gracefully but will NOT silently fall back
 * to in-memory state that breaks multi-instance deployments.
 */

'use strict';

const Redis = require('ioredis');
const pino = require('pino');
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

const IS_PRODUCTION = process.env.NODE_ENV === 'production';

let redis = null;
let _redisHealthy = false;
const redisUrl = process.env.REDIS_URL;

if (redisUrl && /^rediss?:\/\/.+/i.test(redisUrl)) {
    try {
        redis = new Redis(redisUrl, {
            maxRetriesPerRequest: 3,
            retryStrategy: (times) => {
                if (times > 5) {
                    logger.error(`🔴 Redis: Giving up after ${times} retries — distributed locks DISABLED`);
                    _redisHealthy = false;
                    return null; // Stop retrying
                }
                return Math.min(times * 500, 3000);
            },
            lazyConnect: true,
            enableOfflineQueue: true,
            connectTimeout: 10000,
        });

        redis.on('error', (err) => {
            _redisHealthy = false;
            if (IS_PRODUCTION) {
                logger.error(`🔴 [REDIS-PRODUCTION] Connection lost: ${err.message} — rate limiting + idempotency compromised`);
            } else {
                logger.warn(`⚠️ Redis error (non-fatal in dev): ${err.message}`);
            }
        });

        redis.on('connect', () => {
            _redisHealthy = true;
            logger.info('✅ Redis connected — distributed locks ACTIVE');
        });

        redis.on('reconnecting', () => {
            logger.info('🔄 Redis reconnecting...');
        });
    } catch (e) {
        logger.error(`🔴 Redis initialization failed: ${e.message}`);
        redis = null;
    }
} else if (IS_PRODUCTION) {
    logger.error('════════════════════════════════════════════════════════════');
    logger.error('🔴 CRITICAL: REDIS_URL is not configured in production!');
    logger.error('   Distributed locks, rate limiting, and idempotency');
    logger.error('   will NOT work across multiple server instances.');
    logger.error('   Set REDIS_URL in your environment variables.');
    logger.error('════════════════════════════════════════════════════════════');
}

module.exports = {
    redis,
    isRedisEnabled: Boolean(redis),
    isRedisHealthy: () => _redisHealthy,

    /**
     * Simple distributed lock (NX + PX).
     * In dev without Redis, returns true (optimistic).
     * In production without Redis, returns false (fail-safe).
     */
    acquireLock: async (key, ttlMs = 30000) => {
        // 18 julio 2026: el comentario de arriba ("fail-safe en producción")
        // no se cumplía en este caso -- devolvía `true` sin chequear
        // IS_PRODUCTION cuando `redis` es null (ej. REDIS_URL configurada
        // pero la conexión inicial falló en runtime). En un despliegue
        // híbrido multi-instancia (Render+DigitalOcean), esto permitía que
        // DOS instancias creyeran tener el lock de conexión de WhatsApp al
        // mismo tiempo -- riesgo real de QR loops/corrupción de sesión
        // (whatsappSaas.js usa exactamente este lock para /connect).
        // REDIS_URL ya es obligatoria en producción (envValidator.js), así
        // que esta rama solo debería activarse en una falla real de Redis
        // en runtime -- ahí es más seguro negar el lock que fingir tenerlo.
        if (!redis) return IS_PRODUCTION ? false : true;
        try {
            const result = await redis.set(key, 'locked', 'PX', ttlMs, 'NX');
            return result === 'OK';
        } catch (err) {
            logger.warn(`[REDIS] acquireLock error for ${key}: ${err.message}`);
            return IS_PRODUCTION ? false : true;
        }
    },

    releaseLock: async (key) => {
        if (!redis) return;
        try {
            await redis.del(key);
        } catch (err) {
            logger.warn(`[REDIS] releaseLock error for ${key}: ${err.message}`);
        }
    },

    /**
     * Contador de rate limit distribuido (ventana fija, INCR + PEXPIRE en
     * el primer hit). 5 sep 2026 (auditoría externa): el rate limit del
     * widget público (/api/widget/message) vivía en un Map en memoria de
     * UN SOLO proceso -- con 2 workers reales corriendo (sección 55/99),
     * alguien podía esquivar el límite pegándole al otro worker. Fail-open
     * (nunca bloquea tráfico legítimo) si Redis no está disponible --
     * distinto criterio que acquireLock() a propósito: un rate limiter
     * degradado es un riesgo de abuso, no de datos/dinero, así que no
     * vale la pena tirar 500 a usuarios reales por una falla transitoria
     * de Redis.
     */
    incrementRateLimitCounter: async (key, windowMs) => {
        if (!redis) return 1;
        try {
            const count = await redis.incr(key);
            if (count === 1) await redis.pexpire(key, windowMs);
            return count;
        } catch (err) {
            logger.warn(`[REDIS] incrementRateLimitCounter error for ${key}: ${err.message}`);
            return 1;
        }
    },

    /**
     * Health check object for /api/status endpoints.
     */
    getHealthStatus: () => ({
        configured: Boolean(redisUrl),
        connected:  _redisHealthy,
        mandatory:  IS_PRODUCTION,
        url_set:    Boolean(redisUrl),
    }),
};

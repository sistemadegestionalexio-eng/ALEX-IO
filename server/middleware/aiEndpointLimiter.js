// aiEndpointLimiter.js -- extraído de routes/saas.js (refactor de
// estructura, task de archivos monolíticos). Instancia ÚNICA y
// compartida, requerida por /analyze-conversation y /support/ask (antes
// vivían en el mismo archivo y compartían la misma instancia -- si cada
// ruta tuviera su propio limiter, cada una tendría su propio balde de 5
// req/min en vez de compartir uno solo por tenant, un cambio real de
// comportamiento que este refactor evita).
const rateLimit = require('express-rate-limit');
const RedisStore = require('rate-limit-redis').default;
const { redis, isRedisEnabled } = require('../services/redisService');

const aiEndpointLimiter = rateLimit({
    store: isRedisEnabled && redis ? new RedisStore({
        sendCommand: (...args) => redis.call(...args),
    }) : undefined,
    windowMs: 60 * 1000, // 60s window
    limit: 5, // Max 5 queries/min
    message: { error: 'Límite de solicitudes de IA excedido (máximo 5 por minuto). Por favor, espera antes de reintentar.' },
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.tenant?.id || req.ip,
});

module.exports = { aiEndpointLimiter };

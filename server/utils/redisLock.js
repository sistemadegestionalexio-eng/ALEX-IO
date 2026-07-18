async function withLock(redisClient, key, ttlSec, fn) {
    if (!redisClient || typeof redisClient.set !== 'function') {
        // 18 julio 2026: en producción con más de una instancia (ej. híbrido
        // Render+DigitalOcean), correr fn() sin lock cuando Redis no está
        // disponible significa que CADA instancia ejecuta el job al mismo
        // tiempo -- exactamente el "cron duplicado" que señaló la auditoría
        // híbrida. Fail-closed: en producción, sin Redis, se salta el job en
        // vez de arriesgar una ejecución duplicada; en dev (una sola
        // instancia) sigue corriendo sin lock, para no trabar el flujo local.
        if (process.env.NODE_ENV === 'production') {
            console.warn(`[withLock] Redis no disponible en producción -- job "${key}" salteado (fail-closed, evita ejecución duplicada multi-instancia).`);
            return null;
        }
        return fn();
    }
    const acquired = await redisClient.set(
        `lock:${key}`, '1', 'NX', 'EX', ttlSec
    );
    if (!acquired) return null; // Another instance is currently executing the job
    try { 
        return await fn(); 
    } finally {
        await redisClient.del(`lock:${key}`).catch(() => {});
    }
}

module.exports = { withLock };

async function withLock(redisClient, key, ttlSec, fn) {
    if (!redisClient || typeof redisClient.set !== 'function') {
        // Fallback: if Redis client is not active/available, run normally without distributed locking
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

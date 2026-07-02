const express = require('express');
const router = express.Router();
const isolationManager = require('../utils/tenantIsolation');
const { supabase } = require('../services/supabaseClient');
const { redis } = require('../services/redisService');
const { campaignQueue } = require('../services/campaignQueueService');

// Basic Health Check (No auth, used by Render)
router.get('/', async (req, res) => {
    try {
        // Ping Supabase to ensure connection
        await Promise.race([
            supabase.from('profiles').select('id').limit(1),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Supabase timeout')), 2000))
        ]);
        res.json({
            status: "ok",
            uptime_seconds: process.uptime(),
            worker_id: process.env.WORKER_ID || "worker-01",
            environment: process.env.NODE_ENV || "production",
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        res.status(503).json({
            status: "error",
            reason: "database_unavailable",
            message: err.message,
            timestamp: new Date().toISOString()
        });
    }
});

// Detailed Health Check (Requires Admin Token)
router.get('/detailed', async (req, res) => {
    const token = req.headers.authorization?.split(' ')[1];
    
    if (token !== process.env.ADMIN_HEALTH_TOKEN && process.env.NODE_ENV === 'production') {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const checks = { supabase: 'unknown', redis: 'unknown', bull: 'unknown' };
    let overallStatus = 'ok';

    // Check Supabase
    try {
        await Promise.race([
            supabase.from('profiles').select('id').limit(1),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Supabase timeout')), 2000))
        ]);
        checks.supabase = 'ok';
    } catch(e) {
        checks.supabase = 'error';
        overallStatus = 'degraded';
    }

    // Check Redis
    try {
        if (redis) {
            const pong = await redis.ping();
            checks.redis = pong === 'PONG' ? 'ok' : 'error';
            if (pong !== 'PONG') overallStatus = 'degraded';
        } else {
            checks.redis = 'disabled';
        }
    } catch(e) {
        checks.redis = 'error';
        overallStatus = 'degraded';
    }

    // Check Bull
    try {
        if (campaignQueue) {
            const counts = await campaignQueue.getJobCounts();
            checks.bull = counts ? 'ok' : 'error';
        } else {
            checks.bull = 'disabled';
        }
    } catch(e) {
        checks.bull = 'error';
    }

    const instancesStatus = isolationManager.getStatus();
    
    let active = 0;
    let crashed = 0;
    let suspended = 0;

    Object.values(instancesStatus).forEach(instance => {
        if (instance.status === 'active') active++;
        else if (instance.status === 'crashed') crashed++;
        else if (instance.status === 'suspended') suspended++;
    });

    const memoryUsage = process.memoryUsage();
    const httpStatus = overallStatus === 'ok' ? 200 : 503;
    
    res.status(httpStatus).json({
        status: overallStatus,
        worker_id: process.env.WORKER_ID || "worker-01",
        dependencies: checks,
        bots: {
            total: Object.keys(instancesStatus).length,
            active,
            crashed,
            suspended
        },
        instances: instancesStatus,
        memory: {
            used_mb: Math.round(memoryUsage.heapUsed / 1024 / 1024),
            total_mb: Math.round(memoryUsage.heapTotal / 1024 / 1024),
            rss_mb: Math.round(memoryUsage.rss / 1024 / 1024)
        },
        uptime_seconds: Math.floor(process.uptime()),
        environment: process.env.NODE_ENV || "production",
        timestamp: new Date().toISOString()
    });
});

module.exports = router;

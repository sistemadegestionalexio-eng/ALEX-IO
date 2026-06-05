const express = require('express');
const router = express.Router();
const isolationManager = require('../utils/tenantIsolation');

// Basic Health Check (No auth, used by Render)
router.get('/', (req, res) => {
    res.json({
        status: "ok",
        uptime_seconds: process.uptime(),
        worker_id: process.env.WORKER_ID || "worker-01",
        environment: process.env.NODE_ENV || "production",
        timestamp: new Date().toISOString()
    });
});

// Detailed Health Check (Requires Admin Token)
router.get('/detailed', (req, res) => {
    const token = req.headers.authorization?.split(' ')[1];
    
    if (token !== process.env.ADMIN_HEALTH_TOKEN && process.env.NODE_ENV === 'production') {
        return res.status(401).json({ error: 'Unauthorized' });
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
    
    res.json({
        status: "ok",
        worker_id: process.env.WORKER_ID || "worker-01",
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

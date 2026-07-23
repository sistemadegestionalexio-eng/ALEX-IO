// Error tracking init + process-level shutdown/error handlers, extracted from index.js
// (refactor: task #35, no behavior change — pure cut/paste/rewire).
const { supabase } = require('../services/supabaseClient');

function initErrorTracking(app) {
    try {
        const { initErrorTracker, errorHandlerMiddleware } = require('../services/errorTracker');
        initErrorTracker(app);
        // Mount the error handler AFTER all routes (Express convention)
        app.use(errorHandlerMiddleware);
    } catch (e) {
        console.warn(`⚠️ [BOOT] Error tracker init failed: ${e.message}`);
    }
}

function registerShutdownHandlers(server) {
    // On SIGTERM (Render sends this before stopping), flush any pending state.
    process.on('SIGTERM', async () => {
        console.log('🛑 [SHUTDOWN] SIGTERM received. Flushing state...');
        try {
            if (supabase) {
                await supabase.from('system_heartbeats').insert({
                    hostname: require('os').hostname(),
                    uptime_seconds: Math.floor(process.uptime()),
                    memory_rss_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
                    memory_heap_mb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
                    active_bots: 0,
                    version: process.env.npm_package_version || '2.1.7',
                    status: 'shutdown'
                });
            }
        } catch (e) { /* best effort */ }
        console.log('🛑 [SHUTDOWN] Goodbye.');
        process.exit(0);
    });

    // SECURITY FIX: Global Error Handlers — Graceful shutdown in production
    // Node.js docs warn against continuing after uncaughtException (corrupted state risk)
    process.on('uncaughtException', (error) => {
        const logger = require('../utils/logger');
        logger.error('system', 'uncaughtException', { error: error.message, stack: error.stack });
        if (process.env.NODE_ENV === 'production') {
            console.error('🛑 [FATAL] uncaughtException in production — initiating graceful shutdown');
            try { server.close(); } catch (e) { /* ignore */ }
            setTimeout(() => process.exit(1), 3000); // Give 3s for connections to drain
        }
    });

    process.on('unhandledRejection', (reason) => {
        const logger = require('../utils/logger');
        logger.error('system', 'unhandledRejection', { reason: String(reason) });
        if (process.env.NODE_ENV === 'production') {
            console.error('🛑 [FATAL] unhandledRejection in production — initiating graceful shutdown');
            try { server.close(); } catch (e) { /* ignore */ }
            setTimeout(() => process.exit(1), 3000);
        }
    });
}

module.exports = { initErrorTracking, registerShutdownHandlers };

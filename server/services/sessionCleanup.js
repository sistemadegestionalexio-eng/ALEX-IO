/**
 * server/services/sessionCleanup.js
 *
 * Periodic cleanup of stale WhatsApp sessions (Baileys).
 * Marks sessions as "offline" if they haven't sent a heartbeat/update in X hours.
 * Also cleans up orphaned channel_instances entries.
 *
 * Usage: require and call startSessionCleanup() once during server boot.
 */

'use strict';

const pino = require('pino');
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

// Stale threshold: sessions not updated in 6 hours are marked offline
const STALE_THRESHOLD_HOURS = parseInt(process.env.SESSION_STALE_HOURS, 10) || 6;
// Run cleanup every 2 hours
const CLEANUP_INTERVAL_MS = 2 * 60 * 60 * 1000;

let _cleanupTimer = null;

/**
 * Performs one cleanup cycle.
 */
async function runCleanup() {
    try {
        const { supabaseAdmin } = require('./supabaseClient');
        if (!supabaseAdmin) {
            logger.warn('[SESSION-CLEANUP] Supabase not available, skipping cleanup');
            return;
        }

        const cutoff = new Date(Date.now() - STALE_THRESHOLD_HOURS * 60 * 60 * 1000).toISOString();

        // 1. Mark stale Baileys sessions as offline
        const { data: stale, error: staleErr } = await supabaseAdmin
            .from('whatsapp_sessions')
            .update({ status: 'offline', updated_at: new Date().toISOString() })
            .eq('status', 'online')
            .eq('provider', 'baileys')
            .lt('updated_at', cutoff)
            .select('instance_id');

        if (staleErr) {
            logger.warn(`[SESSION-CLEANUP] Error marking stale sessions: ${staleErr.message}`);
        } else if (stale && stale.length > 0) {
            const ids = stale.map(s => s.instance_id).join(', ');
            logger.info(`[SESSION-CLEANUP] 🧹 Marked ${stale.length} stale Baileys session(s) offline: ${ids}`);
        }

        // 2. Clean up sessions that have been disconnected for over 30 days
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const { data: old, error: oldErr } = await supabaseAdmin
            .from('whatsapp_sessions')
            .delete()
            .eq('status', 'disconnected')
            .lt('updated_at', thirtyDaysAgo)
            .select('instance_id');

        if (oldErr) {
            logger.warn(`[SESSION-CLEANUP] Error deleting old disconnected sessions: ${oldErr.message}`);
        } else if (old && old.length > 0) {
            logger.info(`[SESSION-CLEANUP] 🗑️ Deleted ${old.length} session(s) disconnected for 30+ days`);
        }

        // 3. Log summary
        logger.info(`[SESSION-CLEANUP] ✅ Cleanup cycle complete at ${new Date().toISOString()}`);

    } catch (err) {
        logger.error(`[SESSION-CLEANUP] Unexpected error: ${err.message}`);
    }
}

/**
 * Starts the periodic cleanup timer.
 * Safe to call multiple times — will not create duplicate timers.
 */
function startSessionCleanup() {
    if (_cleanupTimer) return; // Already running

    logger.info(`[SESSION-CLEANUP] 🕐 Started — checking every ${CLEANUP_INTERVAL_MS / 3600000}h for sessions stale > ${STALE_THRESHOLD_HOURS}h`);

    // Run once on startup (delayed 30s to let boot complete)
    setTimeout(() => runCleanup(), 30_000);

    // Then repeat on interval
    _cleanupTimer = setInterval(() => runCleanup(), CLEANUP_INTERVAL_MS).unref();

    // Don't prevent Node from exiting
    if (_cleanupTimer.unref) _cleanupTimer.unref();
}

/**
 * Stops the cleanup timer (for graceful shutdown / testing).
 */
function stopSessionCleanup() {
    if (_cleanupTimer) {
        clearInterval(_cleanupTimer);
        _cleanupTimer = null;
        logger.info('[SESSION-CLEANUP] Stopped');
    }
}

module.exports = { startSessionCleanup, stopSessionCleanup, runCleanup };

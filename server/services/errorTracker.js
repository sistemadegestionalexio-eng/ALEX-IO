/**
 * server/services/errorTracker.js
 *
 * Lightweight error tracking and crash reporting.
 * If SENTRY_DSN is set, uses Sentry. Otherwise, logs to Supabase table `error_logs`.
 * Provides a unified API so the rest of the codebase doesn't care which backend is used.
 *
 * Usage:
 *   const { initErrorTracker, captureException, captureMessage } = require('./errorTracker');
 *   initErrorTracker(app);  // Call once during boot with the Express app
 *   captureException(err, { tenantId, channel: 'whatsapp' });
 */

'use strict';

const pino = require('pino');
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

let _sentry = null;
let _supabase = null;

/**
 * Initializes the error tracker.
 * @param {import('express').Application} app - Express app (used by Sentry for request context)
 */
function initErrorTracker(app) {
    // ── Option 1: Sentry (preferred for production) ──────────────────────────
    if (process.env.SENTRY_DSN) {
        try {
            _sentry = require('@sentry/node');
            _sentry.init({
                dsn: process.env.SENTRY_DSN,
                environment: process.env.NODE_ENV || 'development',
                release: process.env.npm_package_version || '2.1.7',
                tracesSampleRate: parseFloat(process.env.SENTRY_TRACES_RATE || '0.1'),
                // Don't send PII
                sendDefaultPii: false,
            });

            // Sentry request handler (must be first middleware)
            if (app && _sentry.Handlers) {
                app.use(_sentry.Handlers.requestHandler());
            }

            logger.info('✅ [ERROR-TRACKER] Sentry initialized');
        } catch (err) {
            logger.warn(`⚠️ [ERROR-TRACKER] Sentry init failed (install @sentry/node): ${err.message}`);
            _sentry = null;
        }
    }

    // ── Option 2: Supabase fallback ──────────────────────────────────────────
    if (!_sentry) {
        try {
            const { supabaseAdmin } = require('./supabaseClient');
            _supabase = supabaseAdmin;
            logger.info('✅ [ERROR-TRACKER] Using Supabase error_logs table as fallback');
        } catch (e) {
            logger.warn('⚠️ [ERROR-TRACKER] No tracking backend available (no Sentry, no Supabase)');
        }
    }

    // ── Global uncaught exception / rejection handlers ───────────────────────
    process.on('uncaughtException', (err) => {
        logger.error(`🔴 UNCAUGHT EXCEPTION: ${err.message}`);
        captureException(err, { severity: 'fatal', source: 'uncaughtException' });
    });

    process.on('unhandledRejection', (reason) => {
        const err = reason instanceof Error ? reason : new Error(String(reason));
        logger.error(`🔴 UNHANDLED REJECTION: ${err.message}`);
        captureException(err, { severity: 'error', source: 'unhandledRejection' });
    });
}

/**
 * Captures an exception with optional context.
 * @param {Error} err
 * @param {Object} [context] - { tenantId, channel, severity, source, ... }
 */
function captureException(err, context = {}) {
    if (!err) return;

    // Always log locally
    logger.error({ err: err.message, ...context }, '[ERROR-TRACKER] Exception captured');

    // Send to Sentry
    if (_sentry) {
        _sentry.withScope((scope) => {
            if (context.tenantId) scope.setUser({ id: context.tenantId });
            if (context.channel) scope.setTag('channel', context.channel);
            if (context.source) scope.setTag('source', context.source);
            scope.setLevel(context.severity || 'error');
            _sentry.captureException(err);
        });
        return;
    }

    // Fallback: log to Supabase (non-blocking, best-effort)
    if (_supabase) {
        _supabase.from('error_logs').insert({
            error_message: err.message,
            error_stack:   (err.stack || '').substring(0, 2000),
            severity:      context.severity || 'error',
            source:        context.source || 'unknown',
            tenant_id:     context.tenantId || null,
            channel:       context.channel || null,
            metadata:      JSON.stringify(context),
            created_at:    new Date().toISOString(),
        }).then(() => {}).catch(() => {}); // fire and forget
    }
}

/**
 * Captures a message/event (non-exception).
 * @param {string} message
 * @param {Object} [context]
 */
function captureMessage(message, context = {}) {
    logger.info({ ...context }, `[ERROR-TRACKER] ${message}`);

    if (_sentry) {
        _sentry.withScope((scope) => {
            if (context.tenantId) scope.setUser({ id: context.tenantId });
            scope.setLevel(context.severity || 'info');
            _sentry.captureMessage(message);
        });
        return;
    }

    if (_supabase) {
        _supabase.from('error_logs').insert({
            error_message: message,
            severity:      context.severity || 'info',
            source:        context.source || 'manual',
            tenant_id:     context.tenantId || null,
            channel:       context.channel || null,
            metadata:      JSON.stringify(context),
            created_at:    new Date().toISOString(),
        }).then(() => {}).catch(() => {});
    }
}

/**
 * Express error-handling middleware. Mount AFTER all routes.
 */
function errorHandlerMiddleware(err, req, res, next) {
    captureException(err, {
        source: 'express_error_handler',
        tenantId: req.tenant?.id,
        path: req.path,
        method: req.method,
    });

    if (_sentry && _sentry.Handlers) {
        _sentry.Handlers.errorHandler()(err, req, res, next);
    } else {
        if (!res.headersSent) {
            res.status(500).json({ error: 'Internal server error' });
        }
    }
}

module.exports = {
    initErrorTracker,
    captureException,
    captureMessage,
    errorHandlerMiddleware,
};

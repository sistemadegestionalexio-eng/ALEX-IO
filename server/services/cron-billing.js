/**
 * server/services/cron-billing.js
 *
 * Cron jobs for:
 *   1. Daily expiration check (2am UTC) — moves expired subscriptions to grace_period,
 *      then grace_period to free/expired after 3 days.
 *   2. Monthly message reset (1st of month, 0am UTC) — resets monthly_messages_used.
 *
 * Also exports a manual HTTP endpoint:  POST /api/cron/run
 * Header: x-master-key: <value of CRON_MASTER_KEY in env>
 * (17 oct 2026, auditoría de seguridad: este comentario documentaba un
 * valor literal específico como si fuera "el" header real -- riesgo de
 * que alguien lo use tal cual en Render en vez de una clave propia
 * aleatoria, dado que el repo es legible. El código nunca tuvo ese
 * string como fallback, solo caía a ADMIN_HEALTH_TOKEN; ver abajo.)
 */

'use strict';

const express    = require('express');
const { createClient } = require('@supabase/supabase-js');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');

// ── Supabase ──────────────────────────────────────────────────────────────────
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
);

// ── node-cron (install: npm install node-cron) ────────────────────────────────
let cron = null;
try {
    cron = require('node-cron');
} catch (_) {
    console.warn('[CRON] node-cron not installed — cron jobs disabled. Run: npm install node-cron');
}

// ─────────────────────────────────────────────────────────────────────────────
// JOB 1 — Expire subscriptions and advance grace periods
// Runs every day at 2:00 AM UTC
// ─────────────────────────────────────────────────────────────────────────────
async function runExpirationJob() {
    console.log('[CRON] ⏰ Running expiration job...');
    const now = new Date().toISOString();
    let affected1 = 0;
    let affected2 = 0;

    try {
        // Step 1: active subscriptions whose subscription_ends_at has passed → grace_period
        const { data: expiredActive, error: e1 } = await supabase
            .from('users')
            .update({
                subscription_status:  'grace_period',
                grace_period_ends_at: new Date(Date.now() + 3 * 86400_000).toISOString(),
                updated_at:           now,
            })
            .eq('subscription_status', 'active')
            .lt('subscription_ends_at', now)
            .select('id');

        if (e1) {
            console.error('[CRON] Error en step 1 (active→grace_period):', {
                message: e1?.message, code: e1?.code, details: e1?.details, hint: e1?.hint
            });
        } else {
            affected1 = expiredActive?.length || 0;
            console.log(`[CRON] Step 1: ${affected1} tenants moved to grace_period`);
        }

        // Step 2: grace_period tenants whose grace_period_ends_at has passed → free/expired
        // 'FREE' en mayúscula a propósito -- todo el resto del sistema
        // (requirePlan, hasPurchasedAddon, el filtro de este mismo archivo
        // en runMonthlyResetJob) compara contra 'FREE' en mayúscula. Un
        // 'free' en minúscula acá escaparía silenciosamente de esos checks.
        const { data: expiredGrace, error: e2 } = await supabase
            .from('users')
            .update({
                plan:                  'FREE',
                subscription_status:   'expired',
                monthly_message_limit: 0,  // fix: was 500, expired users get 0
                updated_at:            now,
            })
            .eq('subscription_status', 'grace_period')
            .lt('grace_period_ends_at', now)
            .select('id');

        if (e2) {
            console.error('[CRON] Error en step 2 (grace_period→expired):', {
                message: e2?.message, code: e2?.code, details: e2?.details, hint: e2?.hint
            });
        } else {
            affected2 = expiredGrace?.length || 0;
            console.log(`[CRON] Step 2: ${affected2} tenants downgraded to free/expired`);
        }
    } catch (err) {
        console.error('[CRON] expirationJob unhandled error:', err.message);
    }

    return { step1_grace: affected1, step2_expired: affected2 };
}

// ─────────────────────────────────────────────────────────────────────────────
// JOB 2 — Monthly message counter reset
// Runs on the 1st of every month at 0:00 AM UTC
// ─────────────────────────────────────────────────────────────────────────────
async function runMonthlyResetJob() {
    console.log('[CRON] 🔄 Running monthly message reset...');
    let resetCount = 0;

    try {
        // FREE queda afuera a propósito: sus 200 mensajes son un tope
        // ÚNICO para probar el producto, no un cupo mensual -- si se
        // resetearan todos los meses, nunca se vería forzado a pagar
        // (bug de negocio encontrado el 13 julio 2026, ver
        // 17_FIX_NEW_USER_FREE_DEFAULTS.sql).
        // 20 oct 2026: whatsapp_official_messages_used (el contador del
        // regalo gratis de Meta, ver sql/65_WHATSAPP_OVERAGE_BILLING.sql)
        // se resetea para TODOS los tenants, FREE incluido -- a
        // diferencia de monthly_messages_used, el regalo de Meta es un
        // beneficio mensual real que ofrece Meta mismo, no un tope de
        // prueba de ALEX IO; no tiene el mismo riesgo de negocio que
        // resetear el tope de FREE.
        const { data: reset, error } = await supabase
            .from('users')
            .update({
                monthly_messages_used: 0,
                whatsapp_official_messages_used: 0,
                updated_at: new Date().toISOString(),
            })
            .eq('subscription_status', 'active')
            .neq('plan', 'FREE')
            .select('id');

        // 18 nov 2026 (A18, tanda 1): este update (reset del contador de
        // Meta para los tenants FREE) nunca chequeaba `error` -- a
        // diferencia del de arriba (mismo job, tenants no-FREE), que sí
        // lo hacía. Mismo bug que el resto de A18: el cliente de Supabase
        // no tira excepción ante un error de Postgrest, resuelve
        // {data, error} normalmente.
        const { error: freeResetErr } = await supabase
            .from('users')
            .update({ whatsapp_official_messages_used: 0, updated_at: new Date().toISOString() })
            .eq('plan', 'FREE');
        if (freeResetErr) {
            console.error('[CRON] Error reseteando whatsapp_official_messages_used de tenants FREE:', {
                message: freeResetErr?.message, code: freeResetErr?.code, details: freeResetErr?.details, hint: freeResetErr?.hint
            });
        }

        if (error) {
            console.error('[CRON] Error en reset mensual:', {
                message: error?.message, code: error?.code, details: error?.details, hint: error?.hint
            });
        } else {
            resetCount = reset?.length || 0;
            console.log(`[CRON] ✅ Reset mensual completado: ${resetCount} tenants reseteados`);
        }
    } catch (err) {
        console.error('[CRON] monthlyResetJob unhandled error:', err.message);
    }

    return { tenants_reset: resetCount };
}

// ─────────────────────────────────────────────────────────────────────────────
// Start cron schedules
// ─────────────────────────────────────────────────────────────────────────────
function startCronJobs() {
    if (!cron) {
        console.warn('[CRON] node-cron not available — skipping automatic scheduling');
        return;
    }

    // Daily at 2am UTC
    cron.schedule('0 2 * * *', () => {
        withLock(redis, 'billing_expiration_job', 3500, () => 
            runExpirationJob()
        ).catch(err => console.error('[CRON] expirationJob crashed:', err));
    }, { timezone: 'UTC' });

    // 1st of each month at midnight UTC
    cron.schedule('0 0 1 * *', () => {
        withLock(redis, 'billing_monthly_reset_job', 3500, () =>
            runMonthlyResetJob()
        ).catch(err => console.error('[CRON] monthlyResetJob crashed:', err));
    }, { timezone: 'UTC' });

    // Daily at 3am UTC — Afiliados: promueve comisiones de pending_clearance
    // a approved a los 7 días (commissionEngine.js's approveClearedCommissions).
    // Sin este cron ninguna comisión pasaba nunca de pending_clearance a
    // approved -- el motor existía desde antes pero nunca se llamaba desde
    // ningún lado (ver CLAUDE.md, hallazgo del informe de Partners/White Label).
    cron.schedule('0 3 * * *', () => {
        withLock(redis, 'billing_commission_clearance', 3500, () =>
            require('./commissionEngine').approveClearedCommissions()
        ).catch(err => console.error('[CRON] approveClearedCommissions crashed:', err));
    }, { timezone: 'UTC' });

    console.log('[CRON] ✅ Billing crons scheduled (expiration: 02:00 UTC daily, reset: 1st of month, commission clearance: 03:00 UTC daily)');
}

// ─────────────────────────────────────────────────────────────────────────────
// Manual trigger router  POST /api/cron/run
// Header: x-master-key: <valor real de CRON_MASTER_KEY, nunca un literal
// documentado acá -- generarlo con `openssl rand -hex 32` y cargarlo en
// Render, nunca reusar ADMIN_HEALTH_TOKEN a propósito>
// ─────────────────────────────────────────────────────────────────────────────
const cronRouter = express.Router();

cronRouter.post('/run', async (req, res) => {
    const masterKey = process.env.CRON_MASTER_KEY || process.env.ADMIN_HEALTH_TOKEN;
    if (!masterKey || req.headers['x-master-key'] !== masterKey) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    try {
        const { approveClearedCommissions } = require('./commissionEngine');
        const [expirationResult, resetResult, commissionsCleared] = await Promise.all([
            runExpirationJob(),
            runMonthlyResetJob(),
            approveClearedCommissions(),
        ]);

        return res.json({
            success:            true,
            timestamp:          new Date().toISOString(),
            expiration:         expirationResult,
            reset:              resetResult,
            commissionsCleared: commissionsCleared || null,
        });
    } catch (err) {
        console.error('[CRON] Manual trigger error:', err.message);
        return res.status(500).json({ error: err.message });
    }
});

module.exports = { startCronJobs, cronRouter, runExpirationJob, runMonthlyResetJob };

/**
 * Observability Service (Sprint 5 - SRE Hardening)
 * Trackea latencias, SLOs por plataforma y estados end-to-end.
 */
const { sendPagerAlert } = require('../utils/pager');
const crypto = require('crypto');
const autoHealingService = require('./autoHealingService');
const operationalState = require('./operationalState');

const { sendAlert } = require('./alertService');
const { trace, context, SpanStatusCode } = require('@opentelemetry/api');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const cron = require('node-cron');

const tracer = trace.getTracer('alex-brain', '1.0.0');

const dailyTenantStats = new Map();

function recordAiUsage(tenantId, tokens, cost) {
    if (!tenantId) return;
    let stat = dailyTenantStats.get(tenantId);
    if (!stat) {
        stat = { messages: 0, latencySum: 0, tokens: 0, cost: 0 };
        dailyTenantStats.set(tenantId, stat);
    }
    stat.tokens += tokens;
    stat.cost += cost;
}

/**
 * withTrace: Wraps an async function in an OTel span
 */
async function withTrace(spanName, attributes, fn) {
    return tracer.startActiveSpan(spanName, async (span) => {
        if (attributes) span.setAttributes(attributes);
        try {
            const result = await fn();
            span.setStatus({ code: SpanStatusCode.OK });
            return result;
        } catch (err) {
            span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
            span.recordException(err);
            throw err;
        } finally {
            span.end();
        }
    });
}

const metrics = new Map(); // key: instance_id + channel

function getKey(instance_id, channel) {
    return `${instance_id}:${channel}`;
}

function getOrCreateMetric(instance_id, channel, tenant_id) {
    const key = getKey(instance_id, channel);

    if (!metrics.has(key)) {
        metrics.set(key, {
            total: 0,
            success: 0,
            error: 0,
            latencies: [],
            last_errors: [],
            tenant_id
        });
    }

    return metrics.get(key);
}

function trackEvent(event) {
    const { instance_id, channel, status, latency_ms, error_message, tenant_id } = event;

    // Record for daily telemetry
    if (tenant_id) {
        let stat = dailyTenantStats.get(tenant_id);
        if (!stat) {
            stat = { messages: 0, latencySum: 0, tokens: 0, cost: 0 };
            dailyTenantStats.set(tenant_id, stat);
        }
        stat.messages += 1;
        if (latency_ms) {
            stat.latencySum += latency_ms;
        }
    }

    const metric = getOrCreateMetric(instance_id, channel, tenant_id);
    metric.total++;

    if (status === "success") {
        metric.success++;
    } else {
        metric.error++;
        metric.last_errors.push({
            timestamp: new Date().toISOString(),
            error: error_message
        });

        if (metric.last_errors.length > 20) metric.last_errors.shift();

        // 🚨 SRE ALERTING: If error rate > 50% in last 10 messages for a tenant, alert!
        const recentSuccessRate = (metric.success / metric.total);
        if (metric.total > 10 && recentSuccessRate < 0.5) {
            sendAlert('ALTA TASA DE ERROR', `El bot ${instance_id} para el tenant ${tenant_id} está fallando críticamente.`, 'CRITICAL', {
                tenant: tenant_id,
                error_rate: `${(1 - recentSuccessRate) * 100}%`,
                last_error: error_message
            });
        }
    }

    metric.latencies.push(latency_ms);
    if (metric.latencies.length > 100) metric.latencies.shift();

    // Integración con Auto-Healing Pro
    try {
        const currentMetrics = getMetrics(instance_id, channel);
        const healthState = autoHealingService.evaluateHealth(currentMetrics);
        autoHealingService.updateInstanceHealth(instance_id, channel, healthState).catch(() => {});
    } catch (e) {}
}

function getMetrics(instance_id, channel) {
    const metric = metrics.get(getKey(instance_id, channel));
    if (!metric) return null;

    const success_rate = metric.total ? (metric.success / metric.total) * 100 : 0;
    const sorted = [...metric.latencies].sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;

    return {
        total: metric.total,
        success_rate,
        p95_latency: p95,
        errors: metric.error,
        last_errors: metric.last_errors,
        tenant_id: metric.tenant_id
    };
}

function getHealthSnapshot() {
    const allMetrics = Array.from(metrics.values());
    const totalRequests = allMetrics.reduce((acc, m) => acc + m.total, 0);
    const totalErrors = allMetrics.reduce((acc, m) => acc + m.error, 0);
    
    return {
        status: 'Observability V5 (Hardened)',
        total_active_instances: metrics.size,
        total_requests: totalRequests,
        global_error_rate: totalRequests ? (totalErrors / totalRequests * 100).toFixed(2) + '%' : '0%',
        critical_instances: allMetrics.filter(m => m.total > 10 && (m.success / m.total) < 0.8).map(m => m.tenant_id)
    };
}

function getBotHealthScore(instance_id) {
    // Basic calculation: success rate + latency factor
    let totalScore = 100;
    let found = false;

    for (const [key, metric] of metrics.entries()) {
        if (key.startsWith(instance_id)) {
            found = true;
            const successRate = metric.total ? (metric.success / metric.total) : 1;
            const errorPenalty = (1 - successRate) * 50; // up to 50 points penalty for errors
            
            // Latency penalty (if p95 > 5s)
            const sorted = [...metric.latencies].sort((a, b) => a - b);
            const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
            const latencyPenalty = p95 > 5000 ? Math.min((p95 - 5000) / 1000, 20) : 0;

            totalScore -= (errorPenalty + latencyPenalty);
        }
    }

    if (!found) {
        if (operationalState.isPaused(instance_id)) return 50;
        return 100;
    }

    return Math.max(0, Math.min(100, Math.round(totalScore)));
}

async function flushDailyTelemetry() {
    const today = new Date().toISOString().split('T')[0];
    const db = supabaseAdmin || supabase;
    
    if (!db) {
        console.warn('[Telemetry] Supabase client not initialized, skipping daily telemetry flush');
        return;
    }

    if (dailyTenantStats.size === 0) return;

    console.log(`[Telemetry] Flushing daily telemetry for ${dailyTenantStats.size} tenants...`);

    for (const [tenantId, stats] of dailyTenantStats.entries()) {
        if (stats.messages === 0 && stats.tokens === 0) continue;

        // 18 julio 2026: antes era un .upsert() que REEMPLAZABA la fila --
        // en modo multi-instancia (Render+DigitalOcean), dos flushes del
        // mismo tenant/día se pisaban entre sí (last-write-wins), perdiendo
        // la telemetría parcial de la instancia que flusheó primero. Ahora
        // es una RPC de incremento atómico (server/sql/25_FIX_TELEMETRY_RACE_CONDITION.sql)
        // que SUMA en vez de reemplazar, resuelta con el lock de fila de
        // Postgres -- dos llamadas concurrentes se serializan solas.
        const { error } = await db.rpc('increment_tenant_telemetry_daily', {
            p_tenant_id: tenantId,
            p_day: today,
            p_messages: stats.messages,
            p_tokens: stats.tokens,
            p_latency_sum_ms: stats.latencySum,
            p_cost_usd: stats.cost
        });

        if (error) {
            console.error(`[Telemetry] Error flushing telemetry for tenant ${tenantId}:`, error.message);
        } else {
            console.log(`[Telemetry] Telemetry flushed for tenant ${tenantId}: ${stats.messages} msgs, ${stats.tokens} tokens, cost $${stats.cost.toFixed(4)}`);
        }
    }

    // Reset stats for the new day
    dailyTenantStats.clear();
}

// Pedido A (12 dic 2026): node-cron arma su propio setTimeout recursivo
// (heartBeatTimeout, en node_modules/node-cron/dist/cjs/scheduler/runner.js)
// y no lo unref() -- si cron.schedule() corre apenas se importa el módulo,
// cualquier proceso que requiera observability.js (directo o, como
// alexBrain.js, indirecto) queda colgado para siempre sin que nadie lo
// pida. Se saca de nivel de módulo a una función explícita, con el mismo
// patrón start/stop que ya usan los demás servicios de fondo (ver
// lifecycle/backgroundJobs.js) -- en producción se llama una sola vez
// desde ahí, nunca al importar.
let dailyFlushTask = null;
function startDailyTelemetryFlushCron() {
    if (dailyFlushTask) return;
    dailyFlushTask = cron.schedule('59 23 * * *', () => {
        flushDailyTelemetry().catch(console.error);
    });
}

function stopDailyTelemetryFlushCron() {
    if (dailyFlushTask) {
        dailyFlushTask.stop();
        dailyFlushTask = null;
    }
}

module.exports = {
    trackEvent,
    getMetrics,
    getHealthSnapshot,
    getBotHealthScore,
    withTrace,
    recordAiUsage,
    flushDailyTelemetry,
    startDailyTelemetryFlushCron,
    stopDailyTelemetryFlushCron
};

/**
 * aiCostTracker.js — Motor Financiero de Costos IA para ALEX IO v5
 *
 * Registra tokens usados por cada bot/tenant y calcula el costo en USD.
 * Usa "fire and forget" — no bloquea el loop de mensajes.
 * 
 * Uso:
 *   const { trackAIUsage } = require('./aiCostTracker');
 *   trackAIUsage({ tenantId, instanceId, provider, tokensIn, tokensOut, model });
 */

const { supabase } = require('./supabaseClient');
const { MODELS } = require('../config/aiModels');

// ── Cost table per 1K tokens (USD) ───────────────────────────────────────────
// Source: official pricing pages as of 2026
//
// 20 octubre 2026: las claves de Claude ('claude-3-5-sonnet', 'claude-opus-4',
// 'claude-sonnet-4') NUNCA coincidían con los modelos reales que de verdad se
// llaman hoy (MODELS.CLAUDE='claude-sonnet-5', MODELS.CLAUDE_FAST=
// 'claude-haiku-4-5') -- calculateCost() usa `.includes()` (substring), así
// que cualquier llamada real a Claude caía en silencio al precio 'default'
// ($1/$2 por 1K), no al precio real de Claude. Se agregan las claves reales
// usando config/aiModels.js (una sola fuente para el ID del modelo); las
// claves viejas se dejan para no romper el cálculo de filas históricas de
// ai_usage_logs que ya tengan ese nombre guardado.
const COST_PER_1K = {
    // OpenAI
    'gpt-4o':               { in: 0.005,    out: 0.015    },
    [MODELS.OPENAI_CHAT]:   { in: 0.00015,  out: 0.0006   },
    'gpt-4-turbo':          { in: 0.01,     out: 0.03     },
    'gpt-3.5-turbo':        { in: 0.0005,   out: 0.0015   },

    // Anthropic / Claude -- precio real vigente (post precio introductorio,
    // ver CLAUDE.md sección 22): Sonnet $3/$15 por millón, Haiku $1/$5 por millón.
    [MODELS.CLAUDE]:        { in: 0.003,    out: 0.015    },
    [MODELS.CLAUDE_FAST]:   { in: 0.001,    out: 0.005    },
    // Nombres viejos/retirados -- solo para no romper el cálculo de filas
    // históricas de ai_usage_logs que ya los tengan guardados.
    'claude-3-5-sonnet':    { in: 0.003,    out: 0.015    },
    'claude-3-haiku':       { in: 0.00025,  out: 0.00125  },
    'claude-opus-4':        { in: 0.015,    out: 0.075    },
    'claude-sonnet-4':      { in: 0.003,    out: 0.015    },

    // Google Gemini
    [MODELS.GEMINI]:        { in: 0.000075, out: 0.0003   },
    'gemini-1.5-pro':       { in: 0.00125,  out: 0.005    },
    'gemini-1.5-flash':     { in: 0.000075, out: 0.0003   },

    // DeepSeek
    [MODELS.DEEPSEEK]:      { in: 0.00014,  out: 0.00028  },
    'deepseek-reasoner':    { in: 0.00055,  out: 0.00219  },

    // MiniMax
    [MODELS.MINIMAX]:       { in: 0.0001,   out: 0.0001   },

    // Default fallback
    'default':              { in: 0.001,    out: 0.002    }
};

// ── Cost calculation ──────────────────────────────────────────────────────────

function calculateCost(model, tokensIn, tokensOut) {
    const normalizedModel = Object.keys(COST_PER_1K).find(k =>
        model?.toLowerCase().includes(k.toLowerCase())
    ) || 'default';

    const rates = COST_PER_1K[normalizedModel];
    const costIn  = (tokensIn  / 1000) * rates.in;
    const costOut = (tokensOut / 1000) * rates.out;
    return Math.round((costIn + costOut) * 1_000_000) / 1_000_000; // round to 6 decimals
}

// ── Fire and forget tracker ───────────────────────────────────────────────────

/**
 * Records AI token usage without blocking the message loop.
 * Safe to call without await.
 *
 * @param {Object} params
 * @param {string} params.tenantId    - Tenant UUID
 * @param {string} params.instanceId  - Bot instance ID
 * @param {string} params.provider    - 'openai' | 'anthropic' | 'gemini' | 'deepseek'
 * @param {string} params.model       - Model name e.g. 'gpt-4o-mini'
 * @param {number} params.tokensIn    - Input tokens (prompt)
 * @param {number} params.tokensOut   - Output tokens (completion)
 * @param {string} [params.messageId] - Optional message ID for tracing
 * @param {string} [params.orgRef] - 4 oct 2026 (API motor, Etapa 3): org_ref
 *   de marca blanca del lado del caller (ej. Puentes Globales) -- permite
 *   agregar gasto por organización en vez de solo por tenant. Opcional,
 *   null para cualquier tráfico que no venga de la API motor.
 */
function trackAIUsage({ tenantId, instanceId, provider, model, tokensIn = 0, tokensOut = 0, messageId = null, orgRef = null }) {
    if (!tenantId || !supabase) return;

    // Fire and forget — don't await, don't block
    setImmediate(async () => {
        try {
            const costUsd = calculateCost(model, tokensIn, tokensOut);

            // 1. Insert usage log
            await supabase.from('ai_usage_logs').insert({
                tenant_id:   tenantId,
                instance_id: instanceId,
                message_id:  messageId,
                org_ref:     orgRef,
                provider:    provider || 'unknown',
                model:       model    || 'unknown',
                tokens_in:   tokensIn,
                tokens_out:  tokensOut,
                total_tokens: tokensIn + tokensOut,
                cost_usd:    costUsd,
                created_at:  new Date().toISOString()
            });

            // 2. Update tenant billing totals (atomic increment)
            await supabase.rpc('increment_ai_spend', {
                p_tenant_id: tenantId,
                p_cost_usd:  costUsd,
                p_tokens:    tokensIn + tokensOut
            });

            // 3. Update in-memory telemetry aggregates
            try {
                const observability = require('./observability');
                observability.recordAiUsage(tenantId, tokensIn + tokensOut, costUsd);
            } catch (e) {
                console.warn('[AI Cost] Observability link failed:', e.message);
            }

            if (costUsd > 0.01) { // only log meaningful costs
                console.log(`💰 [AI Cost] tenant=${tenantId} model=${model} tokens=${tokensIn+tokensOut} cost=$${costUsd.toFixed(6)}`);
            }
        } catch (err) {
            // Never throw — this is fire and forget
            console.warn(`⚠️ [AI Cost] Failed to track usage: ${err.message}`);
        }
    });
}

// ── Platform-scope usage (sin tenant) ─────────────────────────────────────────

/**
 * 18 nov 2026 (A7, corrección de verdict del dueño): costo de IA que no
 * pertenece a ningún tenant -- hoy, Jarvis (herramienta interna de
 * SuperAdmin, sin tenantId -- ver jarvisOrchestrator.js). A propósito NO
 * reusa trackAIUsage() con un tenantId inventado: un tenant falso
 * contaminaría v_ai_cost_summary y, peor, increment_ai_spend() le
 * sumaría gasto a una fila real o inexistente de `users`. Esta función
 * inserta en ai_platform_usage_logs (tabla separada, ver
 * sql/84_AI_PLATFORM_USAGE_LOGS.sql) y nunca llama increment_ai_spend --
 * no hay tenant al que facturarle nada. El objetivo es visibilidad de
 * costo interno, no facturación.
 *
 * @param {Object} params
 * @param {string} params.source      - Qué feature de plataforma generó el gasto, ej. 'jarvis'
 * @param {string} [params.instanceId]
 * @param {string} params.provider
 * @param {string} params.model
 * @param {number} [params.tokensIn]
 * @param {number} [params.tokensOut]
 * @param {string} [params.messageId]
 */
function trackPlatformAIUsage({ source, instanceId = null, provider, model, tokensIn = 0, tokensOut = 0, messageId = null }) {
    if (!source || !supabase) return;

    setImmediate(async () => {
        try {
            const costUsd = calculateCost(model, tokensIn, tokensOut);

            await supabase.from('ai_platform_usage_logs').insert({
                source,
                instance_id: instanceId,
                message_id:  messageId,
                provider:    provider || 'unknown',
                model:       model    || 'unknown',
                tokens_in:   tokensIn,
                tokens_out:  tokensOut,
                total_tokens: tokensIn + tokensOut,
                cost_usd:    costUsd,
                created_at:  new Date().toISOString()
            });

            if (costUsd > 0.01) {
                console.log(`💰 [AI Cost][platform] source=${source} model=${model} tokens=${tokensIn+tokensOut} cost=$${costUsd.toFixed(6)}`);
            }
        } catch (err) {
            // Never throw — this is fire and forget
            console.warn(`⚠️ [AI Cost][platform] Failed to track usage: ${err.message}`);
        }
    });
}

// ── Get tenant cost summary ───────────────────────────────────────────────────

async function getTenantCostSummary(tenantId, days = 30) {
    if (!supabase) return null;

    const since = new Date();
    since.setDate(since.getDate() - days);

    const { data, error } = await supabase
        .from('ai_usage_logs')
        .select('provider, model, tokens_in, tokens_out, total_tokens, cost_usd, created_at')
        .eq('tenant_id', tenantId)
        .gte('created_at', since.toISOString())
        .order('created_at', { ascending: false });

    if (error) throw error;

    const logs = data || [];
    const summary = {
        total_cost_usd:   logs.reduce((s, l) => s + (l.cost_usd || 0), 0),
        total_tokens:     logs.reduce((s, l) => s + (l.total_tokens || 0), 0),
        total_messages:   logs.length,
        by_provider:      {},
        by_model:         {},
        daily_costs:      {}
    };

    for (const log of logs) {
        // By provider
        if (!summary.by_provider[log.provider]) {
            summary.by_provider[log.provider] = { cost_usd: 0, tokens: 0, messages: 0 };
        }
        summary.by_provider[log.provider].cost_usd  += log.cost_usd || 0;
        summary.by_provider[log.provider].tokens     += log.total_tokens || 0;
        summary.by_provider[log.provider].messages  += 1;

        // By model
        if (!summary.by_model[log.model]) {
            summary.by_model[log.model] = { cost_usd: 0, tokens: 0 };
        }
        summary.by_model[log.model].cost_usd += log.cost_usd || 0;
        summary.by_model[log.model].tokens   += log.total_tokens || 0;

        // Daily
        const day = log.created_at?.substring(0, 10);
        if (day) {
            summary.daily_costs[day] = (summary.daily_costs[day] || 0) + (log.cost_usd || 0);
        }
    }

    // Round totals
    summary.total_cost_usd = Math.round(summary.total_cost_usd * 1000) / 1000;

    return summary;
}

// ── Uso agregado por org_ref (API motor, Etapa 3 -- GET /api/engine/usage) ───

/**
 * Agrega ai_usage_logs de un tenant por org_ref, para que un caller
 * server-to-server (ej. Puentes Globales) pueda ver cuánto gastó, total y
 * por organización de marca blanca, sin acceso directo a la tabla.
 * @param {string} tenantId
 * @param {object} [opts]
 * @param {Date} [opts.since] - default: hace 30 días
 * @param {Date} [opts.until] - default: ahora
 * @param {string} [opts.orgRef] - si viene, filtra solo esa organización
 */
async function getTenantUsageByOrgRef(tenantId, { since, until, orgRef } = {}) {
    if (!tenantId || !supabase) return { total_cost_usd: 0, total_tokens: 0, total_messages: 0, by_org_ref: {} };

    const sinceDate = since || (() => { const d = new Date(); d.setDate(d.getDate() - 30); return d; })();
    const untilDate = until || new Date();

    const result = {
        since: sinceDate.toISOString(),
        until: untilDate.toISOString(),
        total_cost_usd: 0,
        total_tokens: 0,
        total_messages: 0,
        by_org_ref: {}
    };

    // PAGINATION FIX (auditoría 43277ea, bug #5, opcional/no-seguridad): un
    // select sin paginar sobre ai_usage_logs corta en 1000 filas (límite de
    // Supabase) -- con más uso real, los totales salían MENORES al gasto
    // real, sin ningún aviso. Se pagina con .range() hasta agotar los
    // resultados, acumulando los totales página por página (sin guardar
    // todas las filas en memoria a la vez).
    const PAGE_SIZE = 1000;
    let from = 0;
    while (true) {
        let query = supabase
            .from('ai_usage_logs')
            .select('org_ref, tokens_in, tokens_out, total_tokens, cost_usd, created_at')
            .eq('tenant_id', tenantId)
            .gte('created_at', sinceDate.toISOString())
            .lte('created_at', untilDate.toISOString())
            .range(from, from + PAGE_SIZE - 1);

        if (orgRef) query = query.eq('org_ref', orgRef);

        const { data, error } = await query;
        if (error) throw error;

        const logs = data || [];
        for (const log of logs) {
            const key = log.org_ref || 'sin_org_ref';
            if (!result.by_org_ref[key]) result.by_org_ref[key] = { cost_usd: 0, tokens: 0, messages: 0 };
            result.by_org_ref[key].cost_usd += log.cost_usd || 0;
            result.by_org_ref[key].tokens += log.total_tokens || 0;
            result.by_org_ref[key].messages += 1;

            result.total_cost_usd += log.cost_usd || 0;
            result.total_tokens += log.total_tokens || 0;
            result.total_messages += 1;
        }

        if (logs.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
    }

    result.total_cost_usd = Math.round(result.total_cost_usd * 1_000_000) / 1_000_000;
    for (const key of Object.keys(result.by_org_ref)) {
        result.by_org_ref[key].cost_usd = Math.round(result.by_org_ref[key].cost_usd * 1_000_000) / 1_000_000;
    }

    return result;
}

// ── Get all tenants cost summary (SuperAdmin) ─────────────────────────────────

async function getAllTenantsCostSummary(days = 30) {
    if (!supabase) return [];

    const since = new Date();
    since.setDate(since.getDate() - days);

    const { data, error } = await supabase
        .from('ai_usage_logs')
        .select('tenant_id, cost_usd, total_tokens, provider, created_at')
        .gte('created_at', since.toISOString());

    if (error) throw error;

    const byTenant = {};
    for (const log of data || []) {
        if (!byTenant[log.tenant_id]) {
            byTenant[log.tenant_id] = { cost_usd: 0, tokens: 0, messages: 0 };
        }
        byTenant[log.tenant_id].cost_usd  += log.cost_usd || 0;
        byTenant[log.tenant_id].tokens    += log.total_tokens || 0;
        byTenant[log.tenant_id].messages  += 1;
    }

    return Object.entries(byTenant).map(([tenant_id, stats]) => ({
        tenant_id,
        cost_usd: Math.round(stats.cost_usd * 1000) / 1000,
        tokens:   stats.tokens,
        messages: stats.messages
    })).sort((a, b) => b.cost_usd - a.cost_usd);
}

module.exports = { trackAIUsage, trackPlatformAIUsage, getTenantCostSummary, getAllTenantsCostSummary, getTenantUsageByOrgRef, calculateCost };

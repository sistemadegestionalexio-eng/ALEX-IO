/**
 * aiCreditsService.js — Panel de créditos de IA para SuperAdmin
 *
 * Combina 2 fuentes reales:
 * 1. `ai_provider_credit_loads` -- lo que el dueño carga a mano cada vez
 *    que le agrega saldo a una cuenta (OpenAI/Gemini/DeepSeek/MiniMax/
 *    Claude). No hay forma automática de saber esto -- ningún proveedor
 *    excepto DeepSeek expone una API pública de saldo real con una key
 *    normal de API (confirmado buscando documentación real antes de
 *    escribir esto -- OpenAI/Google atan el billing a APIs de
 *    organización/Cloud Billing que este proyecto no tiene conectadas).
 * 2. `ai_usage_logs` (ya existente, poblada por aiCostTracker.js) -- gasto
 *    ESTIMADO real por tokens×precio de lista, no el gasto real exacto
 *    que factura cada proveedor.
 *
 * `remaining = loaded - estimatedSpent` es una ESTIMACIÓN, no un saldo
 * exacto -- para DeepSeek se complementa con su balance REAL (GET
 * https://api.deepseek.com/user/balance, confirmado contra su doc
 * oficial), la única fuente 100% real disponible hoy.
 *
 * `claude` NO tiene gasto automático trackeado todavía -- las llamadas a
 * Anthropic en este proyecto (compliance gate, agente de seguimiento,
 * consenso/refinamiento de prompt) nunca llaman a trackAIUsage(). Se
 * muestra igual en el panel (carga manual + diagnóstico real vía
 * test-ai-providers) pero con spent siempre en 0 y una nota explícita --
 * más honesto que fabricar un número.
 */

const { supabaseAdmin, isSupabaseEnabled } = require('./supabaseClient');
const axios = require('axios');

const TRACKED_PROVIDERS = ['openai', 'gemini', 'deepseek', 'minimax', 'claude'];
const AUTO_SPEND_TRACKED = new Set(['openai', 'gemini', 'deepseek', 'minimax']);
const LOW_BALANCE_RATIO = 0.15; // avisa cuando queda <15% de lo cargado

async function recordCreditLoad({ provider, amountUsd, note, loadedBy }) {
    if (!TRACKED_PROVIDERS.includes(provider)) {
        throw new Error(`Proveedor desconocido: ${provider}`);
    }
    const amount = Number(amountUsd);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('amountUsd debe ser un número mayor a 0');
    }
    const { data, error } = await supabaseAdmin
        .from('ai_provider_credit_loads')
        .insert({ provider, amount_usd: amount, note: note || null, loaded_by: loadedBy || null })
        .select()
        .single();
    if (error) throw error;
    return data;
}

// Balance REAL de DeepSeek -- la única API de saldo real y pública
// disponible con una key de API normal (confirmado contra
// api-docs.deepseek.com antes de escribir esto).
async function checkDeepSeekRealBalance() {
    const apiKey = (process.env.DEEPSEEK_API_KEY || '').trim();
    if (!apiKey) return { ok: false, error: 'DEEPSEEK_API_KEY no configurada' };
    try {
        const res = await axios.get('https://api.deepseek.com/user/balance', {
            headers: { Authorization: `Bearer ${apiKey}` },
            timeout: 8000
        });
        const usd = (res.data?.balance_infos || []).find(b => b.currency === 'USD') || res.data?.balance_infos?.[0];
        return {
            ok: true,
            isAvailable: !!res.data?.is_available,
            currency: usd?.currency || null,
            totalBalance: usd ? Number(usd.total_balance) : null,
            grantedBalance: usd ? Number(usd.granted_balance) : null,
            toppedUpBalance: usd ? Number(usd.topped_up_balance) : null
        };
    } catch (err) {
        return { ok: false, error: err?.response?.data?.error?.message || err.message };
    }
}

async function getCreditsSummary() {
    const providers = {};
    for (const p of TRACKED_PROVIDERS) {
        providers[p] = { loaded: 0, spentEstimate: 0, remainingEstimate: null, lowBalance: false, autoSpendTracked: AUTO_SPEND_TRACKED.has(p) };
    }

    if (!isSupabaseEnabled || !supabaseAdmin) {
        return { providers, recentLoads: [], deepseekRealBalance: null };
    }

    const [{ data: loads }, { data: usageRows }, deepseekRealBalance] = await Promise.all([
        supabaseAdmin.from('ai_provider_credit_loads').select('provider, amount_usd, note, created_at').order('created_at', { ascending: false }).limit(50),
        supabaseAdmin.from('ai_usage_logs').select('provider, cost_usd'),
        checkDeepSeekRealBalance()
    ]);

    for (const l of loads || []) {
        if (providers[l.provider]) providers[l.provider].loaded += Number(l.amount_usd) || 0;
    }
    for (const u of usageRows || []) {
        if (providers[u.provider]) providers[u.provider].spentEstimate += Number(u.cost_usd) || 0;
    }

    for (const p of TRACKED_PROVIDERS) {
        const info = providers[p];
        info.loaded = Math.round(info.loaded * 100) / 100;
        info.spentEstimate = Math.round(info.spentEstimate * 10000) / 10000;
        if (info.loaded > 0) {
            info.remainingEstimate = Math.round((info.loaded - info.spentEstimate) * 10000) / 10000;
            info.lowBalance = info.remainingEstimate / info.loaded < LOW_BALANCE_RATIO;
        }
    }

    providers.deepseek.realBalance = deepseekRealBalance;
    if (deepseekRealBalance?.ok && deepseekRealBalance.totalBalance !== null) {
        providers.deepseek.lowBalanceReal = !deepseekRealBalance.isAvailable || deepseekRealBalance.totalBalance < 1;
    }

    return { providers, recentLoads: loads || [], deepseekRealBalance };
}

function getLowBalanceProviders(summary) {
    return Object.entries(summary.providers)
        .filter(([, info]) => (info.loaded > 0 && info.lowBalance) || info.lowBalanceReal)
        .map(([provider]) => provider);
}

module.exports = { recordCreditLoad, getCreditsSummary, checkDeepSeekRealBalance, getLowBalanceProviders, TRACKED_PROVIDERS };

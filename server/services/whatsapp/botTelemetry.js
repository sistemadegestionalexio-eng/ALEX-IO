// Bot event log / AI usage telemetry (ring buffer + health score), extracted
// from whatsappSaas.js (refactor: task #35, no behavior change — pure
// cut/paste/rewire).
const { supabase, isSupabaseEnabled } = require('../supabaseClient');
const {
    botEventLogs,
    botAiUsage,
    sessionStatus,
    reconnectAttempts,
    clientConfigs,
    getSocket,
} = require('./whatsappRuntimeState');

const BOT_LOG_MAX = 100;

// Persist critical events to Supabase (fire-and-forget, non-blocking)
const persistBotEvent = async (instanceId, level, message, meta) => {
    if (!isSupabaseEnabled) return;
    try {
        await supabase.from('bot_events').insert({
            instance_id: instanceId,
            level,
            message,
            meta: JSON.stringify(meta),
            created_at: new Date().toISOString()
        });
    } catch (e) {
        // Silently ignore invalid URL or missing table errors for logging
        if (e.message?.includes('Invalid URL')) return;
    }
};

const logBotEvent = (instanceId, level, message, meta = {}) => {
    if (!instanceId) return;
    if (!botEventLogs.has(instanceId)) botEventLogs.set(instanceId, []);
    const logs = botEventLogs.get(instanceId);
    logs.push({ timestamp: new Date().toISOString(), level, message, meta });
    if (logs.length > BOT_LOG_MAX) logs.shift(); // ring buffer

    const ioInstance = getSocket();
    if (ioInstance) {
        // SECURITY FIX: Emit to tenant room only, not globally
        const tenantId = clientConfigs.get(instanceId)?.tenantId;
        if (tenantId) {
            ioInstance.to('tenant:' + tenantId).emit('wa_log', { instanceId, log: { timestamp: new Date().toISOString(), level, message } });
            ioInstance.to('superadmin').emit('wa_log', { instanceId, log: { timestamp: new Date().toISOString(), level, message } });
        }
    }

    // Persist critical events to Supabase (async, non-blocking)
    if (['error', 'warn', 'connection'].includes(level)) {
        persistBotEvent(instanceId, level, message, meta).catch(() => { });
    }
};

// Persist AI usage snapshot to Supabase (fire-and-forget)
const persistAiUsage = async (instanceId, usage) => {
    if (!isSupabaseEnabled) return;
    try {
        await supabase.from('bot_ai_usage').upsert({
            instance_id: instanceId,
            gemini_count: usage.gemini.count,
            gemini_tokens: usage.gemini.tokens,
            openai_count: usage.openai.count,
            openai_tokens: usage.openai.tokens,
            deepseek_count: usage.deepseek.count,
            deepseek_tokens: usage.deepseek.tokens,
            total_messages: usage.total_messages,
            updated_at: new Date().toISOString()
        }, { onConflict: 'instance_id' });
    } catch (e) { /* silent */ }
};

const trackAiUsage = (instanceId, model, tokens = 0) => {
    if (!instanceId) return;
    if (!botAiUsage.has(instanceId)) {
        botAiUsage.set(instanceId, {
            gemini: { count: 0, tokens: 0 },
            openai: { count: 0, tokens: 0 },
            deepseek: { count: 0, tokens: 0 },
            total_messages: 0
        });
    }
    const usage = botAiUsage.get(instanceId);
    const provider = model.includes('gemini') ? 'gemini' : model.includes('gpt') || model.includes('openai') ? 'openai' : model.includes('deepseek') ? 'deepseek' : 'gemini';
    usage[provider].count++;
    usage[provider].tokens += tokens;
    usage.total_messages++;

    // Persist every 10 messages (don't spam DB on every single message)
    if (usage.total_messages % 10 === 0) {
        persistAiUsage(instanceId, usage).catch(() => { });
    }
};

const getBotHealthScore = (instanceId) => {
    const logs = botEventLogs.get(instanceId) || [];
    const status = sessionStatus.get(instanceId);
    const reconnects = reconnectAttempts.get(instanceId) || 0;

    let score = 100;
    // Deduct for errors in last 50 events
    const recentLogs = logs.slice(-50);
    const errorCount = recentLogs.filter(l => l.level === 'error').length;
    const warnCount = recentLogs.filter(l => l.level === 'warn').length;
    score -= errorCount * 5;
    score -= warnCount * 2;
    // Deduct for disconnected status
    if (status?.status !== 'online') score -= 20;
    // Deduct for reconnection attempts
    score -= reconnects * 10;

    return Math.max(0, Math.min(100, score));
};

module.exports = {
    persistBotEvent,
    logBotEvent,
    persistAiUsage,
    trackAiUsage,
    getBotHealthScore,
};

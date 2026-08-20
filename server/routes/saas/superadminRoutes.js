// SuperAdmin bot-oversight routes, extracted from whatsappSaas.js
// (refactor: task #35, no behavior change — pure cut/paste/rewire).
// Mounted under /api/saas by whatsappSaas.js's composed router, same
// relative paths as before.
//
// NOTE: POST /superadmin/bot-action is NOT here yet — it calls into
// connectToWhatsApp/clearSessionRuntime/safeDeletePersistentSession/
// purgeBotData, which still live in whatsappSaas.js and aren't exported.
// Moving it now would require reaching back into whatsappSaas.js's
// internals via a circular require. It stays in whatsappSaas.js until the
// connection-engine/session-lifecycle extraction (later phases) makes
// those functions available to require() from outside.
const express = require('express');
const router = express.Router();

const { supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const {
    botEventLogs,
    botAiUsage,
    sessionStatus,
    clientConfigs,
    reconnectAttempts,
} = require('../../services/whatsapp/whatsappRuntimeState');
const { getBotHealthScore } = require('../../services/whatsapp/botTelemetry');

const sessionsTable = process.env.WHATSAPP_SESSIONS_TABLE || 'whatsapp_sessions';
const usageTable = 'tenant_usage_metrics';

router.get('/superadmin/clients', async (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') return res.status(403).json({ error: 'Acceso Denegado' });
    if (!isSupabaseEnabled) return res.json({ clients: [] });

    try {
        // Load usage + bots snapshots first (avoid "usage is not defined" on partial environments)
        let usageData = [];
        let botsData = [];
        try {
            const { data: usageRows, error: usageErr } = await supabase
                .from(usageTable)
                .select('tenant_id, messages_sent, plan_limit, tokens_consumed');
            if (!usageErr && Array.isArray(usageRows)) usageData = usageRows;
        } catch (_) { }

        try {
            const { data: botRows, error: botErr } = await supabase
                .from(sessionsTable)
                .select('instance_id, tenant_id, owner_email, company_name, status, provider, updated_at');
            if (!botErr && Array.isArray(botRows)) botsData = botRows;
        } catch (_) { }

        // Fetch users using multi-source resolution (app_users -> profiles -> sessions metadata)
        let mergedUsers = [];
        try {
            const { data: appUsers } = await supabase.from('app_users').select('id, email, plan, role');
            if (appUsers) mergedUsers = [...appUsers];
        } catch (_) { }

        try {
            const { data: profiles } = await supabase.from('profiles').select('id, email, plan, role');
            if (profiles) {
                profiles.forEach(p => {
                    if (!mergedUsers.find(u => u.email === p.email)) {
                        mergedUsers.push({ ...p, plan: p.plan || 'FREE', role: p.role || 'USER' });
                    }
                });
            }
        } catch (_) { }

        // Backfill from sessions if user not in tables (Legacy/Migration cases)
        if (botsData.length > 0) {
            botsData.forEach(b => {
                const email = b.owner_email || b.tenant_id;
                if (email && !mergedUsers.find(u => u.email === email || u.id === b.tenant_id)) {
                    mergedUsers.push({ id: b.tenant_id, email: email, plan: 'FREE', role: 'USER' });
                }
            });
        }

        const allUsers = mergedUsers.filter(u => u && u.email);
        const clients = allUsers.map(u => {
            const emailStr = String(u.email || '');
            // Generate a deterministic tenant handle if missing
            const tId = u.id || (emailStr ? `tenant_${Buffer.from(emailStr).toString('base64').substring(0, 8)}` : 'unknown');
            const userUsage = usageData.find(us => us.tenant_id === tId || us.tenant_id === u.id) || { messages_sent: 0, plan_limit: 0, tokens_consumed: 0 };
            const userBots = botsData.filter(b => b.tenant_id === tId || b.tenant_id === u.id);

            return {
                id: u.id,
                tenant_id: tId,
                email: u.email,
                plan: u.plan || 'FREE',
                role: u.role || 'USER',
                usage: userUsage,
                bots: userBots.map(b => ({
                    ...b,
                    health_score: typeof getBotHealthScore === 'function' ? getBotHealthScore(b.instance_id) : 100,
                    reconnect_attempts: (reconnectAttempts && reconnectAttempts.get(b.instance_id)) || 0,
                    ai_usage: (botAiUsage && botAiUsage.get(b.instance_id)) || { gemini: { count: 0, tokens: 0 }, openai: { count: 0, tokens: 0 }, deepseek: { count: 0, tokens: 0 }, total_messages: 0 },
                    last_error: ((botEventLogs && botEventLogs.get(b.instance_id)) || []).filter(l => l.level === 'error').slice(-1)[0] || null,
                    last_event: ((botEventLogs && botEventLogs.get(b.instance_id)) || []).slice(-1)[0] || null
                }))
            };
        });

        return res.json({ success: true, clients });
    } catch (e) {
        console.error('❌ Error superadmin clients list:', e.message);
        // 20 agosto 2026 (auditoría STRIDE, Information Disclosure): mismo
        // patrón ya corregido en el resto de las rutas.
        return res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Error interno del servidor' : e.message });
    }
});

// --- SUPERADMIN: Bot Details (logs, AI usage, health) ---
router.get('/superadmin/bot-details/:instanceId', (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') return res.status(403).json({ error: 'Acceso Denegado' });
    const { instanceId } = req.params;

    const logs = botEventLogs.get(instanceId) || [];
    const aiUsage = botAiUsage.get(instanceId) || { gemini: { count: 0, tokens: 0 }, openai: { count: 0, tokens: 0 }, deepseek: { count: 0, tokens: 0 }, total_messages: 0 };
    const status = sessionStatus.get(instanceId);
    const config = clientConfigs.get(instanceId);

    // Estimated costs (USD)
    const costs = {
        gemini: 0, // Free tier
        openai: (aiUsage.openai.tokens / 1000000) * 0.60, // gpt-4o-mini output pricing
        deepseek: (aiUsage.deepseek.tokens / 1000000) * 0.28,
        total: 0
    };
    costs.total = costs.gemini + costs.openai + costs.deepseek;

    res.json({
        success: true,
        instance_id: instanceId,
        company_name: status?.companyName || config?.companyName || 'Desconocido',
        status: status?.status || 'unknown',
        health_score: getBotHealthScore(instanceId),
        reconnect_attempts: reconnectAttempts.get(instanceId) || 0,
        uptime_seconds: status?.status === 'online' ? process.uptime() : 0,
        ai_usage: aiUsage,
        estimated_costs: costs,
        logs: logs.slice(-50), // Last 50 events
        error_count: logs.filter(l => l.level === 'error').length,
        warn_count: logs.filter(l => l.level === 'warn').length
    });
});

module.exports = router;

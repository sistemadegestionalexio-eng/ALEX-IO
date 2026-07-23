// Small, independent, low-traffic legacy/SRE routes, extracted from index.js
// (refactor: task #35, no behavior change — pure cut/paste/rewire).
const express = require('express');
const router = express.Router();

const { authenticateTenant } = require('../middleware/auth');
const { supabase } = require('../services/supabaseClient');
const { getHealthSnapshot } = require('../services/observability');

const initiatorService = (() => { try { return require('../services/initiatorProfileService'); } catch (e) { return { saveProfile: async () => ({}) }; } })();

// Legacy login removed to enforce Supabase Auth.
router.post('/api/auth/login', (req, res) => {
    res.status(410).json({
        error: 'Este endpoint está obsoletos (AUTH_DEPRECATED). Use Supabase Auth + /api/auth/session-exchange.',
        code: 'AUTH_DEPRECATED'
    });
});

// --- BOT INITIATOR CORE (BIC) ROUTES ---
router.post('/api/saas/bot-initiator', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const profile = req.body;
        const saved = await initiatorService.saveProfile(profile.instance_id || profile.botId, {
            ...profile,
            tenant_id: tenantId
        });
        res.json({ success: true, profile: saved });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.get('/api/saas/bot-initiator/:botId', authenticateTenant, async (req, res) => {
    try {
        const profile = await initiatorService.getProfile(req.params.botId);
        res.json({ success: true, profile });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// WIZARD + CREACIÓN DE BOT (LEGACY/FALLBACK — PROTECTED)
router.post("/save-bot", authenticateTenant, async (req, res) => {
    const { config, prompt } = req.body;
    const { data, error } = await supabase
        .from("bots")
        .insert({ name: config.botName || 'Nuevo Bot', prompt })
        .select();

    if (error) return res.status(500).json(error);
    res.json(data);
});

// GLOBAL CONTROL SYSTEM
// SECURITY FIX (ISSUE-001): Protected — only SUPERADMIN can see infrastructure status
router.get("/system-status", authenticateTenant, async (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }
    const bots = await supabase.from("bots").select('id', { count: 'exact', head: true });
    res.json({
        ai: "ok",
        db: "ok",
        bots: bots.count ?? 0,
        whatsapp: "ready"
    });
});

router.get('/api/sre/health', authenticateTenant, (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }
    return res.json({ success: true, health: getHealthSnapshot() });
});

router.get('/api/sre/logs', authenticateTenant, async (req, res) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }

    try {
        const { data, error } = await supabase
            .from('system_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) throw error;
        return res.json({ success: true, logs: data || [] });
    } catch (error) {
        console.error('Error fetching logs:', error.message);
        return res.status(500).json({ error: 'Error fetching logs' });
    }
});

// GET BOT EMAIL FOR TENANT
router.get('/api/saas/my-email', authenticateTenant, (req, res) => {
    const { getBotEmail } = require('../services/emailChannel');
    res.json({ email: getBotEmail(req.tenant.id) });
});

module.exports = router;

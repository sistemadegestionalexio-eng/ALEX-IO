// WebBot connector endpoints (activate/config, widget.js, standalone iframe
// page), extracted from index.js (refactor: task #35, no behavior change —
// pure cut/paste/rewire).
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const { authenticateTenant } = require('../middleware/auth');
const { supabase } = require('../services/supabaseClient');

// POST /api/saas/webchat-activate — activate webchat module for tenant
router.post('/api/saas/webchat-activate', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { error } = await supabase
            .from('users')
            .update({ webchat_enabled: true, updated_at: new Date().toISOString() })
            .eq('id', tenantId);
        if (error) throw error;
        console.log(`🌐 [WebBot] Activated for tenant ${tenantId}`);
        res.json({ success: true });
    } catch (e) {
        const isProd = process.env.NODE_ENV === 'production';
        res.status(500).json({ error: isProd ? 'Error activando módulo' : e.message });
    }
});

// POST /api/saas/webchat-config — save webchat widget config
router.post('/api/saas/webchat-config', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { config } = req.body;
        if (!config) return res.status(400).json({ error: 'config requerido' });
        const { error } = await supabase
            .from('users')
            .update({ webchat_config: config, updated_at: new Date().toISOString() })
            .eq('id', tenantId);
        if (error) throw error;
        res.json({ success: true });
    } catch (e) {
        const isProd = process.env.NODE_ENV === 'production';
        res.status(500).json({ error: isProd ? 'Error guardando configuración' : e.message });
    }
});

// Clients embed: <script src="https://tuservidor.onrender.com/widget.js" data-tenant="..."></script>
router.get('/widget.js', (req, res) => {
    const widgetPath = path.join(__dirname, '../../client/dist/widget.js');
    const publicPath = path.join(__dirname, '../../client/public/widget.js');
    const filePath = fs.existsSync(widgetPath) ? widgetPath : publicPath;

    if (!fs.existsSync(filePath)) {
        return res.status(404).send('// Widget not found');
    }

    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Cache-Control', 'public, max-age=300'); // 5 min cache
    res.setHeader('Access-Control-Allow-Origin', '*'); // Required for cross-origin embedding
    res.sendFile(filePath);
});

// ── Serve Widget iframe page (optional standalone) ────────────────────────────
router.get('/webchat', (req, res) => {
    const { tenant, instance, color } = req.query;
    res.setHeader('X-Frame-Options', 'ALLOWALL');
    res.setHeader('Content-Security-Policy', "frame-ancestors *");
    res.send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ALEX IO Chat</title>
  <style>body{margin:0;background:#0f172a;height:100vh;display:flex;flex-direction:column}</style>
</head>
<body>
  <script
    src="/widget.js"
    data-tenant="${tenant || ''}"
    data-instance="${instance || ''}"
    data-color="${color || '#6366f1'}"
    data-position="right"
  ></script>
</body>
</html>`);
});

module.exports = router;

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

// GET /api/saas/webchat-config — read current widget config + allowed origins
router.get('/api/saas/webchat-config', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { data, error } = await supabase
            .from('users')
            .select('webchat_config, webchat_allowed_origins')
            .eq('id', tenantId)
            .maybeSingle();
        if (error) throw error;
        res.json({
            config: data?.webchat_config || null,
            allowedOrigins: data?.webchat_allowed_origins || []
        });
    } catch (e) {
        const isProd = process.env.NODE_ENV === 'production';
        res.status(500).json({ error: isProd ? 'Error leyendo configuración' : e.message });
    }
});

// Normaliza una lista de dominios ingresados a mano: sin protocolo, sin
// path, sin espacios, en minúscula, sin duplicados, tope de 10 (evita un
// array gigante por error de tipeo/pegado).
function normalizeOrigins(list) {
    if (!Array.isArray(list)) return [];
    const cleaned = list
        .map(d => String(d || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase())
        .filter(Boolean);
    return [...new Set(cleaned)].slice(0, 10);
}

// POST /api/saas/webchat-config — save webchat widget config y/o dominios permitidos
router.post('/api/saas/webchat-config', authenticateTenant, async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { config, allowedOrigins } = req.body;
        if (config === undefined && allowedOrigins === undefined) {
            return res.status(400).json({ error: 'config o allowedOrigins requerido' });
        }

        const payload = { updated_at: new Date().toISOString() };
        if (config !== undefined) payload.webchat_config = config;
        // 31 jul 2026: whitelist opcional de dominios para el widget
        // público (sección 62 de CLAUDE.md) -- array vacío = sin
        // restricción (comportamiento de siempre).
        if (allowedOrigins !== undefined) payload.webchat_allowed_origins = normalizeOrigins(allowedOrigins);

        const { error } = await supabase
            .from('users')
            .update(payload)
            .eq('id', tenantId);
        if (error) throw error;
        res.json({ success: true, allowedOrigins: payload.webchat_allowed_origins });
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
    // 22 agosto 2026: el Access-Control-Allow-Origin de arriba ya estaba
    // bien puesto, pero Helmet (app.use(helmet(...)) en index.js) manda
    // Cross-Origin-Resource-Policy: same-origin por default en TODA la
    // app, y nadie lo sobreescribía acá -- CORP es un mecanismo del
    // navegador separado de CORS, así que el <script src> de cualquier
    // sitio de un tercero se bloqueaba igual con ERR_BLOCKED_BY_RESPONSE
    // aunque el header de CORS ya estuviera correcto. Confirmado real: el
    // WebChat embebible nunca se había probado antes desde un navegador
    // en un dominio de verdad, solo con curl/servidor directo, que no
    // aplica estas protecciones.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.sendFile(filePath);
});

// 5 sep 2026 (auditoría externa, hallazgo real confirmado): esta ruta
// interpolaba tenant/instance/color de req.query directo en atributos
// HTML sin escapar -- un `?color=x" autofocus onfocus="fetch(...)`
// rompía el atributo `data-color="..."` e inyectaba HTML/JS arbitrario
// (XSS reflejado real). Encima, `Content-Security-Policy:
// "frame-ancestors *"` **reemplazaba** por completo la CSP real de
// Helmet (setHeader sobreescribe, no agrega) -- la respuesta de esta
// ruta específica quedaba sin ningún script-src, así que el script
// inyectado ni siquiera estaba restringido. Fix real: escapar cada
// valor para uso seguro en atributo HTML, Y validar el formato esperado
// de cada uno (tenant/instance son IDs, color es un hex) -- si no
// matchea, se descarta en vez de intentar sanitizar texto arbitrario.
// La CSP de esta ruta ahora restringe script-src a 'self' (no se perdía
// nada real -- el único script que esta página carga es /widget.js,
// mismo origen) mientras sigue permitiendo el embed desde cualquier
// sitio externo (frame-ancestors *, el propósito real de esta página).
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{3,8}$/;

function escapeHtmlAttr(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeQueryValue(raw, pattern, fallback) {
    const value = typeof raw === 'string' ? raw : '';
    return pattern.test(value) ? escapeHtmlAttr(value) : fallback;
}

// ── Serve Widget iframe page (optional standalone) ────────────────────────────
router.get('/webchat', (req, res) => {
    const tenant   = safeQueryValue(req.query.tenant, ID_PATTERN, '');
    const instance = safeQueryValue(req.query.instance, ID_PATTERN, '');
    const color    = safeQueryValue(req.query.color, HEX_COLOR_PATTERN, '#6366f1');
    res.setHeader('X-Frame-Options', 'ALLOWALL');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors *");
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
    data-tenant="${tenant}"
    data-instance="${instance}"
    data-color="${color}"
    data-position="right"
  ></script>
</body>
</html>`);
});

module.exports = router;

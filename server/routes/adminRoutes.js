// server/routes/adminRoutes.js
//
// Refactor de estructura (21 octubre 2026, sin cambio de comportamiento):
// este archivo venía de 1.352 líneas, todo en un solo router. Se dividió
// en sub-routers por dominio bajo server/routes/admin/, mismo patrón ya
// establecido en este proyecto (server/routes/saas/*.js). Este archivo
// queda como el router "padre": aplica las 3 guards reales (auth +
// requireRole('SUPERADMIN') + Supabase requerido) y monta cada
// sub-router -- Express corre esas 3 guards ANTES de delegar a
// cualquier sub-router montado después, así que no hace falta
// reaplicarlas en cada archivo nuevo. El mount en index.js
// (`app.use('/api/admin', authenticateTenant, requireRole('SUPERADMIN'), adminRoutes)`)
// no cambia.
const express = require('express');
const router = express.Router();
const { isSupabaseEnabled, supabaseAdmin } = require('../services/supabaseClient');
const { authenticateTenant, requireRole } = require('../middleware/auth');

// Ensure all routes are protected and only SUPERADMIN can access
router.use(authenticateTenant);
router.use(requireRole('SUPERADMIN'));

// Require Supabase
router.use((req, res, next) => {
    if (!isSupabaseEnabled) {
        return res.status(503).json({ error: 'Supabase is required for admin operations' });
    }
    if (!supabaseAdmin) {
        return res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY is required for admin operations' });
    }
    next();
});

// Rutas top-level (mismos paths exactos que antes, sin prefijo nuevo):
// /health, /test-ai-providers, /test-openai-tts, /ai-credits/*,
// /trigger-followup, /prompt-pipeline-runs, /daily-stress-test-*
router.use('/', require('./admin/healthDiagnostics'));

// /test-telegram, /test-discord, /test-telnyx, /test-ycloud, /test-sandalphon,
// /test-zernio, /zernio-webhook-register, /meta-webhook-fix,
// /test-channel-token, /test-crm-sync
router.use('/', require('./admin/connectorDiagnostics'));

// /sandalphon/google, /sandalphon/crawl, /sandalphon/instagram,
// /sandalphon/jobs/:id, /sandalphon/jobs/:id/results -- herramienta
// interna de prospección del dueño (22 oct 2026, ver cabecera del archivo)
router.use('/', require('./admin/sandalphonRoutes'));

// /tenants, /tenants/:tenantId, /sessions, /reconnect/:instanceId
router.use('/', require('./admin/tenantsSessionsRoutes'));

// /ai-costs, /campaigns, /campaigns/:id
router.use('/', require('./admin/billingCampaignsRoutes'));

// /moltbook/*
router.use('/moltbook', require('./admin/moltbookRoutes'));

// /workers, /workers/:id
router.use('/workers', require('./admin/workersRoutes'));

// /marketing-assets, /marketing-assets/:id
router.use('/marketing-assets', require('./admin/marketingAssetsRoutes'));

module.exports = router;

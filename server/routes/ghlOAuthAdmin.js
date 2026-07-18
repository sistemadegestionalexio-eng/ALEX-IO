/**
 * GHL OAuth Admin — Authenticated endpoint used from the SaaS Dashboard
 * to start the GoHighLevel v2 (OAuth) connection flow for a specific bot.
 *
 * Requires authenticateTenant middleware (JWT session).
 */
const express = require('express');
const router = express.Router();
const {
  buildAuthorizationUrl,
  createOAuthState,
  getGhlClientId,
  getGhlClientSecret
} = require('../utils/ghlOAuth');

// ══════════════════════════════════════════════════════════════
// POST /api/saas/ghl/oauth/start — Create signed OAuth URL
// ══════════════════════════════════════════════════════════════
router.post('/oauth/start', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    const instanceId = req.body?.instanceId;
    if (!instanceId) {
      return res.status(400).json({ error: 'instanceId es requerido' });
    }

    if (!getGhlClientId() || !getGhlClientSecret()) {
      return res.status(500).json({
        error: 'GoHighLevel OAuth no está configurado en el servidor',
        code: 'GHL_OAUTH_NOT_CONFIGURED'
      });
    }

    const state = createOAuthState({
      tenantId,
      instanceId,
      email: req.tenant.email,
      returnTo: req.body?.returnTo || '/?ghl=success'
    });

    res.json({ authorizationUrl: buildAuthorizationUrl({ req, state }) });
  } catch (err) {
    console.error('[GHL-ADMIN] POST /oauth/start error:', err.message);
    res.status(500).json({ error: 'Error al iniciar OAuth de GoHighLevel' });
  }
});

module.exports = router;

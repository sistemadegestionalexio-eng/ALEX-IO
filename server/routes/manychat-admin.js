/**
 * ManyChat Admin — Authenticated endpoints for token management
 * 
 * These routes require authenticateTenant middleware (JWT session).
 * Used from the SaaS Dashboard to generate, view, and revoke ManyChat tokens.
 */
const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const crypto = require('crypto');
const {
  buildAuthorizationUrl,
  createOAuthState,
  getManychatClientId,
  getManychatClientSecret
} = require('../utils/manychatOAuth');
const { isChannelAllowedForPlan } = require('../utils/planChannelGate');

// ── Helper: Generate a secure ALEX_ token ────────────────────
function generateToken() {
  const uuid = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  return `ALEX_${uuid}`;
}


// ══════════════════════════════════════════════════════════════
// GET /api/saas/manychat/oauth/status — OAuth connection status
// ══════════════════════════════════════════════════════════════
router.get('/oauth/status', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    const { data, error } = await supabase
      .from('whatsapp_sessions')
      .select('instance_id, company_name, external_mapping_key, status, updated_at')
      .eq('tenant_id', tenantId)
      .eq('provider', 'manychat')
      .eq('status', 'online')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[MANYCHAT-ADMIN] Error fetching OAuth status:', error.message);
      return res.status(500).json({ error: 'Error al obtener el estado OAuth' });
    }

    res.json({
      connected: !!data,
      pageName: data?.company_name || null,
      pageId: data?.external_mapping_key || null,
      instanceId: data?.instance_id || null,
      updatedAt: data?.updated_at || null
    });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] GET /oauth/status error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ══════════════════════════════════════════════════════════════
// POST /api/saas/manychat/oauth/start — Create signed OAuth URL
// ══════════════════════════════════════════════════════════════
router.post('/oauth/start', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    if (!isChannelAllowedForPlan('manychat', req.tenant.plan)) {
      return res.status(403).json({
        error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
        code: 'INSUFFICIENT_PLAN'
      });
    }

    if (!getManychatClientId() || !getManychatClientSecret()) {
      return res.status(500).json({
        error: 'ManyChat OAuth no está configurado en el servidor',
        code: 'MANYCHAT_OAUTH_NOT_CONFIGURED'
      });
    }

    const state = createOAuthState({
      tenantId,
      email: req.tenant.email,
      returnTo: req.body?.returnTo || '/?manychat=success'
    });

    res.json({ authorizationUrl: buildAuthorizationUrl({ req, state }) });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] POST /oauth/start error:', err.message);
    res.status(500).json({ error: 'Error al iniciar OAuth de ManyChat' });
  }
});

// ══════════════════════════════════════════════════════════════
// DELETE /api/saas/manychat/oauth/disconnect — Disconnect OAuth session
// ══════════════════════════════════════════════════════════════
router.delete('/oauth/disconnect', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    const db = supabaseAdmin || supabase;
    const { error } = await db
      .from('whatsapp_sessions')
      .update({
        status: 'disconnected',
        meta_access_token: null,
        updated_at: new Date().toISOString()
      })
      .eq('tenant_id', tenantId)
      .eq('provider', 'manychat');

    if (error) {
      console.error('[MANYCHAT-ADMIN] Error disconnecting OAuth:', error.message);
      return res.status(500).json({ error: 'Error al desconectar ManyChat' });
    }

    res.json({ disconnected: true });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] DELETE /oauth/disconnect error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ══════════════════════════════════════════════════════════════
// GET /api/saas/manychat/token — Get current token
// ══════════════════════════════════════════════════════════════
router.get('/token', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    const { data, error } = await supabase
      .from('users')
      .select('manychat_api_token')
      .eq('id', tenantId)
      .maybeSingle();

    if (error) {
      console.error('[MANYCHAT-ADMIN] Error fetching token:', error.message);
      return res.status(500).json({ error: 'Error al obtener el token' });
    }

    res.json({
      token:    data?.manychat_api_token || null,
      hasToken: !!data?.manychat_api_token
    });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] GET /token error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ══════════════════════════════════════════════════════════════
// POST /api/saas/manychat/token/generate — Generate new token
// ══════════════════════════════════════════════════════════════
router.post('/token/generate', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    if (!isChannelAllowedForPlan('manychat', req.tenant.plan)) {
      return res.status(403).json({
        error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
        code: 'INSUFFICIENT_PLAN'
      });
    }

    const newToken = generateToken();

    const { error } = await supabase
      .from('users')
      .update({ manychat_api_token: newToken })
      .eq('id', tenantId);

    if (error) {
      console.error('[MANYCHAT-ADMIN] Error generating token:', error.message);
      return res.status(500).json({ error: 'Error al generar el token' });
    }

    console.log(`[MANYCHAT-ADMIN] ✅ Token generated for tenant ${tenantId.substring(0, 8)}...`);

    res.json({
      token:     newToken,
      generated: true
    });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] POST /token/generate error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ══════════════════════════════════════════════════════════════
// DELETE /api/saas/manychat/token/revoke — Revoke token
// ══════════════════════════════════════════════════════════════
router.delete('/token/revoke', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    const { error } = await supabase
      .from('users')
      .update({ manychat_api_token: null })
      .eq('id', tenantId);

    if (error) {
      console.error('[MANYCHAT-ADMIN] Error revoking token:', error.message);
      return res.status(500).json({ error: 'Error al revocar el token' });
    }

    console.log(`[MANYCHAT-ADMIN] 🔒 Token revoked for tenant ${tenantId.substring(0, 8)}...`);

    res.json({ revoked: true });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] DELETE /token/revoke error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ══════════════════════════════════════════════════════════════
// GET /api/saas/manychat/stats — Dashboard stats
// ══════════════════════════════════════════════════════════════
router.get('/stats', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'No autenticado' });

    // Active conversations count
    const { data: convos, error: convoErr } = await supabase
      .from('manychat_conversations')
      .select('id', { count: 'exact' })
      .eq('tenant_id', tenantId);

    // Messages processed today
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const { data: msgs, error: msgErr } = await supabase
      .from('messages')
      .select('id', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .like('remote_jid', 'manychat_%')
      .gte('created_at', todayStart.toISOString());

    // Leads generated from ManyChat
    const { data: leads, error: leadErr } = await supabase
      .from('leads')
      .select('id', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .like('remote_jid', 'manychat_%');

    res.json({
      conversations: convos?.length || 0,
      messagesToday: msgs?.length   || 0,
      leadsGenerated: leads?.length || 0
    });
  } catch (err) {
    console.error('[MANYCHAT-ADMIN] GET /stats error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

module.exports = router;

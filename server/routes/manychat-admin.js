/**
 * ManyChat Admin — Authenticated endpoints for token management
 * 
 * These routes require authenticateTenant middleware (JWT session).
 * Used from the SaaS Dashboard to generate, view, and revoke ManyChat tokens.
 */
const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const crypto = require('crypto');

// ── Helper: Generate a secure ALEX_ token ────────────────────
function generateToken() {
  const uuid = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  return `ALEX_${uuid}`;
}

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

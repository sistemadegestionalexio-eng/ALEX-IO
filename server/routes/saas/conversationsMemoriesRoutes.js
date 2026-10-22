/**
 * server/routes/saas/conversationsMemoriesRoutes.js
 * Extraído de routes/saas.js (refactor de estructura, task de archivos
 * monolíticos -- CLAUDE.md, lote verde). Cero cambio de comportamiento:
 * mismos paths, métodos, shapes de respuesta y status codes que antes.
 * Se monta como sub-router dentro de routes/saas.js, que sigue siendo el
 * único punto de entrada real (mismo mount en index.js de siempre).
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');

// SECURITY FIX (ISSUE-007): Never expose internal error details in production
const isDev = process.env.NODE_ENV !== 'production';
const safeError = (err) => isDev ? err.message : 'Error interno del servidor';

// ============================================
// GET CONVERSATIONS (LiveChat Optimizado)
// ============================================
router.get('/conversations', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Auth required' });
    const { data, error } = await supabase.rpc('get_conversations', {
      p_tenant_id: tenantId,
      p_limit: 50
    });
    if (error) throw error;
    res.json({ conversations: data || [] });
  } catch (error) {
    console.error('[CONVERSATIONS] Error:', error.message);
    res.status(500).json({ error: safeError(error) });
  }
});

// ============================================
// MEMORIES
// ============================================
// SECURITY FIX: Added tenant_id filter to prevent cross-tenant memory access
router.get('/api/memories', async (req, res) => {
  try {
    const { customer_id, phone } = req.query;
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Auth required' });
    if (!customer_id && !phone) return res.status(400).json({ error: 'customer_id o phone requerido' });

    let data, error;
    if (phone) {
        const result = await supabase.rpc('get_client_memories', { p_tenant_id: tenantId, p_phone: phone });
        data = result.data; error = result.error;
    } else {
        const result = await supabase
          .from('customer_memories')
          .select('*')
          .eq('customer_id', customer_id)
          .eq('tenant_id', tenantId)
          .order('created_at', { ascending: false });
        data = result.data; error = result.error;
    }

    if (error) throw error;
    res.json(data || []);
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener memorias' });
  }
});

// SECURITY FIX: Added tenant_id to insert to prevent cross-tenant contamination
router.post('/api/memories', async (req, res) => {
  try {
    const { customer_id, memory, bot_id } = req.body;
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Auth required' });
    if (!customer_id || !memory) return res.status(400).json({ error: 'customer_id y memory requeridos' });

    const { data, error } = await supabase
      .from('customer_memories')
      .insert([{ customer_id, memory, bot_id, tenant_id: tenantId }])
      .select()
      .single();
    if (error) throw error;
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ error: 'Error al guardar memoria' });
  }
});

// ============================================
// TRANSLATE MESSAGE (On-demand for Live Chat)
// ============================================
router.post('/translate', async (req, res) => {
  try {
    const { text, targetLang = 'es' } = req.body;
    if (!text) return res.status(400).json({ error: 'text is required' });

    const alexBrain = require('../../services/alexBrain');
    const result = await alexBrain.translateIncomingMessage(text, targetLang);

    res.json({
      original: result.original,
      translated: result.translated,
      model: result.model,
      detectedLang: result.detectedLang || null
    });
  } catch (error) {
    console.error('[Translate] Error:', error.message);
    res.status(500).json({ error: safeError(error) });
  }
});

module.exports = router;

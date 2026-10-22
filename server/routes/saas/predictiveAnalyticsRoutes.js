const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const { aiEndpointLimiter } = require('../../middleware/aiEndpointLimiter');

const isDev = process.env.NODE_ENV !== 'production';
function safeError(error) {
  return isDev ? (error && error.message) : 'Error interno del servidor';
}

// GET TELEMETRY STATS
router.get('/telemetry/stats', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const days = Math.min(parseInt(req.query.days) || 30, 365);

    const { data, error } = await supabase.rpc('get_tenant_telemetry_last_days', {
      p_tenant_id: tenantId,
      p_days: days
    });

    if (error) throw error;

    res.json(data || []);
  } catch (err) {
    console.error('[Telemetry API] Error:', err.message);
    res.status(500).json({ error: safeError(err) });
  }
});

// ============================================
// PREDICTIVE CONVERSION ANALYSIS & LEAD ALERTS
// ============================================
const analysisService = require('../../services/conversationAnalysisService');

// Analyze a specific conversation
router.post('/analyze-conversation', aiEndpointLimiter, async (req, res) => {
  const { remoteJid } = req.body;
  const tenantId = req.tenant.id;
  if (!remoteJid) {
    return res.status(400).json({ error: 'remoteJid is required' });
  }
  try {
    const analysis = await analysisService.analyzeConversation(remoteJid, tenantId);
    res.json({ success: true, analysis });
  } catch (e) {
    res.status(500).json({ error: safeError(e) });
  }
});

// Get historical conversation analyses
router.get('/conversation-analyses', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('conversation_analyses')
      .select('*')
      .eq('tenant_id', req.tenant.id)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) throw error;
    res.json({ analyses: data || [] });
  } catch (e) {
    res.status(500).json({ error: safeError(e) });
  }
});

// Get weekly predictive report
router.get('/conversation-analyses/report', async (req, res) => {
  try {
    const report = await analysisService.getWeeklyReport(req.tenant.id);
    res.json({ success: true, report });
  } catch (e) {
    res.status(500).json({ error: safeError(e) });
  }
});

// GET /top-intent-leads -- 2 agosto 2026: reemplaza el panel "Top Intent
// Leads" de EnterpriseAnalytics.jsx, que hasta ahora tenía 3 leads
// hardcodeados en el frontend (mismos números/porcentajes/tiempos
// siempre, nunca tocaba la API). Usa la tabla real `leads` -- score/
// score_grade ya existen del sistema real de scoring (scoringService.js,
// ver CLAUDE.md sección 6bis). El teléfono se enmascara acá (no en el
// frontend) para no mandar el número completo por la red sin necesidad.
function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 6) return digits || 'Desconocido';
  return `+${digits.slice(0, digits.length - 6)} ${digits.slice(-6, -2)}...${digits.slice(-2)}`;
}

router.get('/top-intent-leads', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('leads')
      .select('phone, remote_jid, name, score, last_message_at')
      .eq('tenant_id', req.tenant.id)
      .not('score', 'is', null)
      .order('score', { ascending: false })
      .limit(5);

    if (error) throw error;

    // 10 agosto 2026: antes, si `leads.phone` era null, este fallback
    // igual mostraba los dígitos crudos del remote_jid como si fueran un
    // teléfono -- para chats @lid (identificador interno de WhatsApp, no
    // un número real) eso mostraba algo como "+68401733 0422...38", un
    // prefijo que ni siquiera es un código de país real. El dueño lo vio
    // en vivo. Ahora, solo se cae al remote_jid cuando NO es un chat @lid
    // (ahí sí es el número real); sin teléfono real, se muestra un rótulo
    // honesto en vez de inventar un número marcable que no existe.
    const leads = (data || []).map(l => {
      const isLidChat = (l.remote_jid || '').endsWith('@lid');
      const displayPhone = l.phone || (isLidChat ? null : (l.remote_jid || '').split('@')[0]);
      return {
        name: displayPhone
          ? maskPhone(displayPhone)
          : (l.name && l.name !== 'desconocido' ? l.name : 'Contacto sin teléfono identificado'),
        hasPhone: !!displayPhone,
        score: (l.score || 0) / 100,
        lastMessageAt: l.last_message_at
      };
    });

    res.json({ leads });
  } catch (e) {
    console.error('[Top Intent Leads] Error:', e.message);
    const isProd = process.env.NODE_ENV === 'production';
    res.status(500).json({ error: isProd ? 'Error cargando leads' : e.message });
  }
});


// Get hot lead alerts
router.get('/lead-alerts', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('lead_alerts')
      .select('*')
      .eq('tenant_id', req.tenant.id)
      .eq('read', false)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ alerts: data || [] });
  } catch (e) {
    res.status(500).json({ error: safeError(e) });
  }
});

// Get accessibility stats
router.get('/inclusive-stats', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { data, error } = await supabase
      .from('user_accessibility_profiles')
      .select('profile_type')
      .eq('tenant_id', tenantId);

    if (error) throw error;

    const total  = data?.length || 0;
    const senior = data?.filter(p => p.profile_type === 'senior_dual').length || 0;

    res.json({
      total_users_analyzed: total,
      senior_dual_count:    senior,
      senior_pct:           total > 0 ? Math.round(senior/total*100) : 0,
      standard_count:       total - senior,
    });
  } catch (e) {
    res.status(500).json({ error: safeError(e) });
  }
});

module.exports = router;

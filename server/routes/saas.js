const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../services/supabaseClient');
const { redis, isRedisEnabled } = require('../services/redisService');
const { sendOwnerAlertEmail } = require('../services/emailChannel');
const { getConfiguredAdminEmails } = require('../utils/adminConfig');
const { isChannelAllowedForPlan } = require('../utils/planChannelGate');
const rateLimit = require('express-rate-limit');
const RedisStore = require('rate-limit-redis').default;

const aiEndpointLimiter = rateLimit({
    store: isRedisEnabled && redis ? new RedisStore({
        sendCommand: (...args) => redis.call(...args),
    }) : undefined,
    windowMs: 60 * 1000, // 60s window
    limit: 5, // Max 5 queries/min
    message: { error: 'Límite de solicitudes de IA excedido (máximo 5 por minuto). Por favor, espera antes de reintentar.' },
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => req.tenant?.id || req.ip,
});
const multer = require('multer');
const pdfParse = require('pdf-parse');
const fs = require('fs');
const os = require('os');
const upload = multer({ dest: os.tmpdir() });
const ragService = require('../services/ragService');
const { createChannelStartToken } = require('../utils/channelLinkToken');
const notificationService = require('../services/notificationService');

// SECURITY FIX (ISSUE-007): Never expose internal error details in production
const isDev = process.env.NODE_ENV !== 'production';
const safeError = (err) => isDev ? err.message : 'Error interno del servidor';


// NOTE: GET/POST /bots, GET /leads and GET /leads/tags live in
// routes/leadsAndBroadcast.js, mounted before this router in index.js —
// that's the version that actually handles these requests. See git
// history for the dead code that used to sit here.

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

    const alexBrain = require('../services/alexBrain');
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

// NOTE: PUT /bots/:id lives in routes/leadsAndBroadcast.js, mounted
// before this router in index.js — that's the version that actually
// handles this request. See git history for the dead code that used to
// sit here (it did NOT update `tone`/`status` on the `bots` table like
// this dead handler did — flagged separately, not fixed as part of this
// cleanup since it's a pre-existing functional gap, not a regression).

// ============================================
// SAVE BOT CREDENTIALS
// ============================================
router.post('/bots/:id/credentials', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const botId = req.params.id;
    const { provider, credentials } = req.body;

    if (!provider || !credentials) {
      return res.status(400).json({ error: 'provider and credentials are required' });
    }

    // Verify session ownership against whatsapp_sessions
    const { data: ownedSession, error: checkErr } = await supabase
        .from('whatsapp_sessions')
        .select('instance_id')
        .eq('instance_id', botId)
        .eq('tenant_id', tenantId)
        .maybeSingle();

    if (checkErr || !ownedSession) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    console.log(`[BOTS] 🔄 Saving credentials for bot ${botId} / provider ${provider}`);

    // Retrieve the UUID of the bot from bot_configs
    let botUuid = null;
    try {
        const { data: bridgeConfig, error: bridgeError } = await supabase
            .from('bot_configs')
            .select('bot_id')
            .eq('instance_id', botId)
            .maybeSingle();

        if (bridgeError) {
            console.error('[BOTS] error buscando bot_configs:', bridgeError.message);
        }

        if (!bridgeConfig?.bot_id) {
            console.warn('[BOTS] sin bot_configs correspondiente para instance_id:', botId, '— se omite el guardado de credenciales en la tabla bots');
        } else {
            botUuid = bridgeConfig.bot_id;
        }
    } catch (e) {
        console.error('[BOTS] Exception buscando bot_configs:', e.message);
    }

    const configUpdate = {};
    if (provider === 'telegram' && credentials.telegram_bot_token) {
        configUpdate.telegram_bot_token = credentials.telegram_bot_token;
    }

    if (Object.keys(configUpdate).length > 0 && botUuid) {
        const { error: botErr } = await supabase
            .from('bots')
            .update(configUpdate)
            .eq('id', botUuid)
            .eq('tenant_id', tenantId);
        if (botErr) console.warn('[BOTS] bots table update failed:', botErr.message);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[BOT-CREDS] Error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ============================================
// CHANNEL CREDENTIALS (Generic — used by TikTok, Discord, 360Dialog UIs)
//
// 23 julio 2026 — reescrito al terminar el conector de TikTok. Bugs reales
// del original: (1) sin gate de plan (un tenant FREE podía guardar
// credenciales de canales Enterprise, esquivando la escalera de la sección
// 58); (2) guardaba los secretos en texto plano en `value`, columna que
// instanceLoader NUNCA lee — el adapter de envío jamás veía las
// credenciales, así que "Conectado" era mentira; (3) nunca seteaba
// external_mapping_key, así que el webhook entrante jamás podía resolver
// el tenant (webhookBroker.resolveInstanceId busca por esa columna);
// (4) instanceId con Date.now() — cada re-guardado creaba una fila nueva
// duplicada en vez de reemplazar la anterior.
// ============================================

// Campos que NUNCA se devuelven al frontend ni se guardan en claro.
const CHANNEL_SECRET_FIELD_RE = /secret|token|password|api_?key/i;

const filterPublicCredentialFields = (credentials) => {
  const publicFields = {};
  for (const [k, v] of Object.entries(credentials || {})) {
    if (!CHANNEL_SECRET_FIELD_RE.test(k)) publicFields[k] = v;
  }
  return publicFields;
};

const channelCredentialsInstanceId = (provider, tenantId) =>
  `${provider}_${tenantId.substring(0, 8)}`;

router.get('/channel-credentials/:provider', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const provider = req.params.provider;

    const { data, error } = await supabase
      .from('whatsapp_sessions')
      .select('value, external_mapping_key, status')
      .eq('tenant_id', tenantId)
      .eq('provider', provider)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    if (data && data.value) {
      let stored = {};
      try {
        stored = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
      } catch (e) { stored = {}; }
      // Filas viejas guardaban secretos en claro en value — filtrarlos
      // SIEMPRE antes de responder, nunca devolver un secreto al cliente.
      return res.json({
        connected: data.status === 'online',
        credentials: filterPublicCredentialFields(stored),
        external_mapping_key: data.external_mapping_key || null
      });
    }

    res.json({ connected: false, credentials: null });
  } catch (err) {
    console.error('[GET-CHANNEL-CREDS] Error:', err.message);
    res.status(500).json({ error: 'Error al obtener credenciales' });
  }
});

router.post('/channel-credentials', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { provider, credentials } = req.body;

    if (!provider || !credentials) {
      return res.status(400).json({ error: 'provider and credentials are required' });
    }

    if (!isChannelAllowedForPlan(provider, req.tenant.plan)) {
      return res.status(403).json({
        error: 'Este canal requiere un plan superior. Actualizá tu plan en alexio.online para activarlo.',
        code: 'INSUFFICIENT_PLAN'
      });
    }

    const { encrypt, decrypt } = require('../utils/encryptionHelper');
    const instanceId = channelCredentialsInstanceId(provider, tenantId);

    // Merge contra lo ya guardado en vez de reemplazar el objeto entero.
    // Discord tiene 2 flujos independientes sobre la MISMA fila (bot
    // compartido + guildId, o bot propio + applicationId/botToken/
    // publicKey) — sin merge, guardar uno borraría los campos del otro.
    // TikTok/360dialog no lo necesitan (siempre mandan el set completo en
    // un solo POST) pero el merge es un no-op para ellos: mandar todos
    // los campos sigue pisando todos los campos, mismo comportamiento
    // que antes.
    let mergedCredentials = { ...credentials };
    try {
      const { data: existingRow } = await supabase
        .from('whatsapp_sessions')
        .select('credentials_encrypted')
        .eq('instance_id', instanceId)
        .maybeSingle();
      if (existingRow?.credentials_encrypted) {
        const existingCredentials = JSON.parse(decrypt(existingRow.credentials_encrypted));
        mergedCredentials = { ...existingCredentials, ...credentials };
      }
    } catch (e) {
      console.warn(`[CHANNEL-CREDS] No se pudieron leer credenciales previas de ${provider}, se guardan solo las nuevas:`, e.message);
    }

    // Clave de ruteo de webhooks entrantes: sin esto, resolveInstanceId()
    // nunca encuentra al tenant y el mensaje cae al bucket default.
    const externalMappingKey =
      req.body.externalMappingKey ||
      mergedCredentials.tiktokSellerId ||
      mergedCredentials.applicationId ||
      mergedCredentials.guildId ||
      null;

    const { error } = await supabase
      .from('whatsapp_sessions')
      .upsert({
        instance_id:           instanceId,
        session_id:            instanceId,
        key_type:              'metadata',
        key_id:                'status',
        // Solo campos NO sensibles en claro (para que la UI muestre estado);
        // los secretos van encriptados a credentials_encrypted, que es lo
        // único que instanceLoader/adapterFactory leen para enviar.
        value:                 JSON.stringify(filterPublicCredentialFields(mergedCredentials)),
        credentials_encrypted: encrypt(JSON.stringify(mergedCredentials)),
        external_mapping_key:  externalMappingKey,
        tenant_id:             tenantId,
        provider:              provider,
        status:                'online',
        company_name:          `${provider.toUpperCase()} Channel`,
        updated_at:            new Date().toISOString()
      }, { onConflict: 'instance_id' });

    if (error) {
      console.error(`[CHANNEL-CREDS] Error saving ${provider} credentials:`, error.message);
      return res.status(500).json({ error: 'Error al guardar credenciales' });
    }

    // Limpieza best-effort de filas duplicadas dejadas por la versión vieja
    // del endpoint (instanceId con Date.now()) — solo las creadas por este
    // mismo endpoint (patrón `${provider}_...`), nunca bots reales (v5_...).
    try {
      await supabase
        .from('whatsapp_sessions')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('provider', provider)
        .like('instance_id', `${provider}_%`)
        .neq('instance_id', instanceId);
    } catch (cleanupErr) {
      console.warn('[CHANNEL-CREDS] Cleanup of legacy rows failed (non-critical):', cleanupErr.message);
    }

    console.log(`[CHANNEL-CREDS] ✅ ${provider} credentials saved for tenant ${tenantId.substring(0, 8)}...`);
    res.json({ success: true, instanceId });
  } catch (err) {
    console.error('[CHANNEL-CREDS] Error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

router.delete('/channel-credentials/:provider', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const provider = req.params.provider;

    // Solo borra filas creadas por este endpoint (patrón `${provider}_...`),
    // nunca un bot real del tenant (v5_...) que casualmente use el provider.
    const { error } = await supabase
      .from('whatsapp_sessions')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('provider', provider)
      .like('instance_id', `${provider}_%`);

    if (error) throw error;
    res.json({ success: true });
  } catch (err) {
    console.error('[DELETE-CHANNEL-CREDS] Error:', err.message);
    res.status(500).json({ error: 'Error al desconectar el canal' });
  }
});

// ============================================
// KNOWLEDGE BASE (RAG)
// ============================================

// Helper to verify bot instance ownership for tenant isolation
async function verifyInstanceOwnership(instanceId, tenantId) {
    const { data, error } = await supabase
        .from('whatsapp_sessions')
        .select('instance_id')
        .eq('instance_id', instanceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
    if (error || !data) return false;
    return true;
}

// "ALEX IO aprende de las respuestas de los clientes" -- insights del
// aprendizaje continuo para el dashboard del dueño.
router.get('/bots/:instanceId/learning-insights', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { instanceId } = req.params;

        if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const { data: patterns, error: patternsErr } = await supabase
            .from('learned_patterns')
            .select('id, pattern_type, description, sample_count, success_rate, context_type, example_bot_message, example_customer_reaction, updated_at')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .eq('is_active', true)
            .order('success_rate', { ascending: false });

        if (patternsErr) return res.status(500).json({ error: safeError(patternsErr) });

        const since = new Date(Date.now() - 7 * 86400000).toISOString();
        const { data: outcomes, error: outcomesErr } = await supabase
            .from('response_outcomes')
            .select('outcome')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .gte('created_at', since);

        if (outcomesErr) return res.status(500).json({ error: safeError(outcomesErr) });

        const outcomeCounts = {};
        for (const row of outcomes || []) {
            outcomeCounts[row.outcome] = (outcomeCounts[row.outcome] || 0) + 1;
        }

        res.json({
            success: true,
            patterns: patterns || [],
            outcomeCounts,
            totalOutcomesLast7Days: (outcomes || []).length
        });
    } catch (err) {
        console.error('[learning-insights] Error:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

router.get('/bots/:instanceId/response-outcomes', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { instanceId } = req.params;
        const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));

        if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
            return res.status(404).json({ error: 'Bot no encontrado' });
        }

        const since = new Date(Date.now() - days * 86400000).toISOString();
        const { data, error } = await supabase
            .from('response_outcomes')
            .select('outcome, outcome_score, signals, context_type, bot_message_summary, customer_reaction_summary, response_time_seconds, created_at')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(200);

        if (error) return res.status(500).json({ error: safeError(error) });

        res.json({ success: true, outcomes: data || [] });
    } catch (err) {
        console.error('[response-outcomes] Error:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// --- DESCARTAR UN PATRÓN APRENDIDO (1 sep 2026) ---
// El aprendizaje continuo (patternLearningService.js) aplica patrones
// sintetizados por IA directo al prompt en vivo, sin ningún paso de
// aprobación -- esto es la única forma de sacar uno que salió mal, sin
// tener que esperar a que 10 patrones mejores lo desplacen por desgaste.
router.patch('/learned-patterns/:id', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { id } = req.params;

        const { data, error } = await supabase
            .from('learned_patterns')
            .update({ is_active: false })
            .eq('id', id)
            .eq('tenant_id', tenantId) // nunca dejar desactivar un patrón de otro tenant
            .select('id')
            .maybeSingle();

        if (error) return res.status(500).json({ error: safeError(error) });
        if (!data) return res.status(404).json({ error: 'Patrón no encontrado' });

        res.json({ success: true });
    } catch (err) {
        console.error('[learned-patterns] Error:', err.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// --- CAMPANA DE NOTIFICACIONES (1 sep 2026) ---
// Genérica desde el día uno -- 3 productores reales ya cableados:
// aprendizaje continuo, resumen diario de seguimiento, campañas
// finalizadas (ver notificationService.js).
router.get('/notifications', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const [notifications, unreadCount] = await Promise.all([
            notificationService.listNotifications(tenantId),
            notificationService.getUnreadCount(tenantId)
        ]);
        res.json({ success: true, notifications, unreadCount });
    } catch (err) {
        console.error('[notifications] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/notifications/:id/read', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        await notificationService.markAsRead(tenantId, req.params.id);
        res.json({ success: true });
    } catch (err) {
        console.error('[notifications/read] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/notifications/read-all', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        await notificationService.markAllAsRead(tenantId);
        res.json({ success: true });
    } catch (err) {
        console.error('[notifications/read-all] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

// List documents
router.get('/knowledge/:instanceId', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { instanceId } = req.params;

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    const docs = await ragService.listDocuments(tenantId, instanceId);
    res.json({ success: true, documents: docs });
  } catch (error) {
    console.error('[RAG] Error listing docs:', error);
    res.status(500).json({ error: safeError(error) });
  }
});

// Upload document (PDF or TXT)
router.post('/knowledge/:instanceId/upload', upload.single('file'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { instanceId } = req.params;
    const file = req.file;

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        if (file) fs.unlinkSync(file.path);
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    if (!file) return res.status(400).json({ error: 'No file uploaded' });

    let text = '';
    const documentName = file.originalname;

    if (file.mimetype === 'application/pdf') {
      const dataBuffer = fs.readFileSync(file.path);
      const pdfData = await pdfParse(dataBuffer);
      text = pdfData.text;
    } else if (file.mimetype === 'text/plain') {
      text = fs.readFileSync(file.path, 'utf8');
    } else {
      fs.unlinkSync(file.path);
      return res.status(400).json({ error: 'Formato no soportado. Usa PDF o TXT.' });
    }

    // Clean up temp file
    fs.unlinkSync(file.path);

    if (!text || text.trim().length === 0) {
      return res.status(400).json({ error: 'El archivo está vacío o no se pudo extraer texto.' });
    }

    const result = await ragService.ingestDocument(tenantId, instanceId, documentName, text);
    
    res.json({ 
      success: true, 
      document: result.document, 
      savedChunks: result.savedChunks 
    });
  } catch (error) {
    console.error('[RAG] Error uploading doc:', error);
    res.status(500).json({ error: safeError(error) || 'Error procesando archivo' });
  }
});

// Delete document
router.delete('/knowledge/:instanceId/:documentName', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { instanceId, documentName } = req.params;

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }
    
    const success = await ragService.deleteDocument(tenantId, instanceId, documentName);
    if (!success) throw new Error('No se pudo eliminar de la base de datos');

    res.json({ success: true });
  } catch (error) {
    console.error('[RAG] Error deleting doc:', error);
    res.status(500).json({ error: safeError(error) });
  }
});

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
const analysisService = require('../services/conversationAnalysisService');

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

// ============================================
// MY CONNECTORS (TENANT OVERVIEW)
// ============================================
router.get('/my-connectors', async (req, res) => {
    const tenantId = req.tenant.id;
    try {
        // 14 julio 2026 (bug real de producción): esta ruta SIEMPRE tiraba
        // 500 -- `.catch()` encadenado directo sobre el query builder de
        // supabase-js no existe como método (no es una Promise real hasta
        // que se resuelve), así que cada `await ... .catch(...)` de acá
        // abajo lanzaba `TypeError: ...catch is not a function` de entrada.
        // Además, `bots` no tiene columnas `provider` ni `updated_at` --
        // la fuente real de proveedor/estado por instancia es
        // `whatsapp_sessions` (igual que en el resto del código).
        const botsResult = await supabase
            .from('whatsapp_sessions')
            .select('instance_id, provider, status, company_name, updated_at')
            .eq('tenant_id', tenantId);
        const bots = botsResult.error ? [] : botsResult.data;

        const connectorsResult = await supabase
            .from('connector_status')
            .select('*')
            .eq('tenant_id', tenantId);
        const connectors = connectorsResult.error ? [] : connectorsResult.data;

        const permissionsResult = await supabase
            .from('tenant_channel_permissions')
            .select('*')
            .eq('tenant_id', tenantId);
        const permissions = permissionsResult.error ? [] : permissionsResult.data;

        // 23 julio 2026: Discord y TikTok dejan de ser 'coming_soon' -- ambos
        // conectores quedaron funcionales y verificados de punta a punta
        // (Discord commit f11ec30, TikTok commit c9993fe). QQ pasa a
        // coming_soon (sí sigue sin probarse). Los estados ahora respetan
        // la escalera de planes de la sección 58/60 en vez de un "Bloqueado"
        // fijo por canal.
        const CHANNELS = [
            { id: 'whatsapp',   name: 'WhatsApp',    icon: '💬', docs: true  },
            { id: 'webbot',     name: 'Web Chat',     icon: '🌐', docs: true  },
            { id: 'meta',       name: 'Meta (IG/FB)', icon: '📘', docs: true  },
            { id: 'telegram',   name: 'Telegram',     icon: '✈️', docs: true  },
            { id: '360dialog',  name: '360dialog',    icon: '🔵', docs: true  },
            { id: 'manychat',   name: 'ManyChat',     icon: '🟠', docs: true  },
            { id: 'telnyx',     name: 'SMS/Telnyx',   icon: '📱', docs: true  },
            { id: 'line',       name: 'LINE',         icon: '🟢', docs: true  },
            { id: 'kakao',      name: 'KakaoTalk',    icon: '🟡', docs: true  },
            { id: 'qq',         name: 'QQ',           icon: '🐧', docs: false, coming_soon: true },
            { id: 'discord',    name: 'Discord',      icon: '🎮', docs: true  },
            { id: 'tiktok',     name: 'TikTok',       icon: '🎵', docs: true  },
        ];

        const alwaysEnabled = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'];
        // Canales con camino de conexión autoservicio por tenant (no requieren
        // que el SuperAdmin les habilite un permiso previo).
        const selfServe = ['discord', 'tiktok'];

        // 'baileys' (WhatsApp Web/QR) es el provider real que se guarda en
        // whatsapp_sessions para el canal 'whatsapp' -- sin este mapeo, un
        // bot de WhatsApp conectado de verdad seguía figurando como
        // "no configurado" en esta lista.
        const PROVIDER_TO_CHANNEL = { baileys: 'whatsapp' };
        const result = CHANNELS.map(ch => {
            const bot = (bots || []).find(b => (PROVIDER_TO_CHANNEL[b.provider] || b.provider) === ch.id);
            const conn = (connectors || []).find(c => c.channel === ch.id);
            const perm = (permissions || []).find(p => p.channel === ch.id);

            let status = 'not_configured';
            if (ch.coming_soon) status = 'coming_soon';
            else if (bot) status = 'connected'; // ya conectado: nunca se bloquea retroactivamente
            else if (!isChannelAllowedForPlan(ch.id, req.tenant.plan)) status = 'disabled'; // candado por plan
            else if (!alwaysEnabled.includes(ch.id) && !selfServe.includes(ch.id) && !(perm && perm.is_enabled)) status = 'disabled'; // Grupo B sin activar
            else if (conn) status = conn.status;

            const is_enabled = status !== 'disabled' && status !== 'coming_soon';

            return {
                ...ch,
                status,
                is_enabled,
                bot_name:      bot?.company_name || null,
                last_activity: conn?.last_activity || bot?.updated_at || null,
                messages_today: conn?.messages_today || 0,
                error:         conn?.error_message || null,
            };
        });

        res.json({ connectors: result });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// AVAILABLE CHANNELS & ACTIVATION (SaaS v5)
// ============================================
router.get('/available-channels', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const tenantPlan = req.tenant.plan;
        const ALWAYS_ON = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'];
        const GATED = {
            telegram: !!process.env.TELEGRAM_BOT_TOKEN,
            line:     !!(process.env.LINE_CHANNEL_ACCESS_TOKEN &&
                         process.env.LINE_CHANNEL_SECRET),
            discord:  !!(process.env.DISCORD_BOT_TOKEN &&
                         process.env.DISCORD_PUBLIC_KEY),
            kakao:    !!process.env.KAKAO_REST_API_KEY,
            telnyx:   !!process.env.TELNYX_API_KEY,
        };

        // Ver cuáles tiene activados este tenant en la tabla bots o permisos.
        // 18 julio 2026: mismo bug ya documentado y corregido en
        // /my-connectors -- `.catch()` encadenado directo sobre el query
        // builder de supabase-js no es una Promise real hasta que se
        // resuelve, así que tiraba 500 siempre. Encontrado de rebote
        // probando el gate de plan agregado en esta misma sesión.
        const permsResult = await supabase
            .from('tenant_channel_permissions')
            .select('*')
            .eq('tenant_id', tenantId);
        const perms = permsResult.error ? [] : permsResult.data;

        const permMap = {};
        (perms || []).forEach(p => { permMap[p.channel] = p.is_enabled || p.enabled; });

        // También ver si ya creó un bot en 'bots'
        const botsResult = await supabase
            .from('bots')
            .select('provider, status')
            .eq('tenant_id', tenantId);
        const bots = botsResult.error ? [] : botsResult.data;
        const botMap = {};
        (bots || []).forEach(b => { botMap[b.provider] = b.status === 'active' || b.status === 'online' || b.status === 'connected'; });

        // TikTok se conecta con credenciales propias del tenant (App ID/Secret
        // vía /channel-credentials), no con token global de SuperAdmin -- su
        // "activado" se lee de whatsapp_sessions, no de bots/permisos.
        const tiktokResult = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('tenant_id', tenantId)
            .eq('provider', 'tiktok')
            .eq('status', 'online')
            .limit(1)
            .maybeSingle();
        const tiktokActivated = !tiktokResult.error && !!tiktokResult.data;

        // Zernio (BSP unificado WhatsApp/Instagram/Facebook) -- mismo
        // criterio que TikTok: credenciales propias del tenant, se lee de
        // whatsapp_sessions en vez de bots/permisos. Cubre las 3
        // plataformas bajo un solo 'zernio' -- activo si el tenant conectó
        // al menos una.
        const zernioResult = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('tenant_id', tenantId)
            .in('provider', ['zernio_whatsapp', 'zernio_instagram', 'zernio_facebook'])
            .eq('status', 'online')
            .limit(1)
            .maybeSingle();
        const zernioActivated = !zernioResult.error && !!zernioResult.data;

        const PLAN_LOCK_MESSAGE = '🔒 Disponible en planes pagos';

        const channels = [
            // Canales siempre activos -- salvo que el tenant sea FREE, en
            // cuyo caso solo WhatsApp (Baileys) queda realmente activo.
            // Un canal ya activado antes de esta restricción (grandfathered)
            // no se bloquea retroactivamente.
            ...ALWAYS_ON.map(ch => {
                const isActivated = ch === 'whatsapp' ? true : (botMap[ch] || permMap[ch] || false);
                if (!isChannelAllowedForPlan(ch, tenantPlan) && !isActivated) {
                    return {
                        id: ch, always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: ch, always_on: true,
                    available: true, activated: true,
                    ui_status: 'active',
                };
            }),
            // Canales avanzados
            ...Object.entries(GATED).map(([ch, globalConfigured]) => {
                const isActivated = botMap[ch] || permMap[ch] || false;
                if (!isChannelAllowedForPlan(ch, tenantPlan) && !isActivated) {
                    return {
                        id: ch, always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: ch,
                    always_on: false,
                    available: globalConfigured,   // ¿el SuperAdmin lo configuró?
                    activated: isActivated,        // ¿este tenant lo activó?
                    ui_status: !globalConfigured ? 'coming_soon'
                             : isActivated ? 'active'
                             : 'available',
                    lock_message: !globalConfigured ? '🔒 Próximamente' : null,
                };
            }),
            // 23 julio 2026: TikTok dejó de ser 'coming_soon' -- conector
            // directo real (Business API, credenciales por tenant), nivel
            // Enterprise en la escalera de planes.
            (() => {
                if (!isChannelAllowedForPlan('tiktok', tenantPlan) && !tiktokActivated) {
                    return {
                        id: 'tiktok', always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: 'tiktok', always_on: false,
                    available: true, activated: tiktokActivated,
                    ui_status: tiktokActivated ? 'active' : 'available',
                };
            })(),
            (() => {
                if (!isChannelAllowedForPlan('zernio', tenantPlan) && !zernioActivated) {
                    return {
                        id: 'zernio', always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: 'zernio', always_on: false,
                    available: true, activated: zernioActivated,
                    ui_status: zernioActivated ? 'active' : 'available',
                };
            })()
        ];

        res.json({ channels });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

router.post('/channels/:channel/activate', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { channel } = req.params;
        // 21 agosto 2026: 'telnyx' se sacó de este flujo genérico -- solo
        // marcaba un flag decorativo (sin comprar ningún número real, sin
        // pegarle a la API de Telnyx en absoluto). La activación real con
        // compra de número vive en telnyxSmsRoutes.js
        // (POST /api/saas/telnyx-sms/activate), addon pago con
        // requireTenantOwner, mismo patrón que el Agente de Voz.
        const GATED = ['telegram','line','discord','kakao'];

        if (channel === 'telnyx') {
            return res.status(410).json({
                error: 'Activá Telnyx desde el panel de Telnyx SMS/WhatsApp (POST /api/saas/telnyx-sms/activate) -- esta ruta ya no lo maneja.'
            });
        }

        if (!GATED.includes(channel)) {
            return res.status(400).json({ error: 'Canal no válido' });
        }

        if (!isChannelAllowedForPlan(channel, req.tenant.plan)) {
            return res.status(403).json({
                error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
                code: 'INSUFFICIENT_PLAN'
            });
        }

        // Verificar que el SuperAdmin lo habilitó en variables globales
        const globalConfigured = {
            telegram: !!process.env.TELEGRAM_BOT_TOKEN,
            line:     !!(process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.LINE_CHANNEL_SECRET),
            discord:  !!(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_PUBLIC_KEY),
            kakao:    !!process.env.KAKAO_REST_API_KEY,
        }[channel];

        if (!globalConfigured) {
            return res.status(403).json({
                error: 'Este canal aún no ha sido configurado globalmente por el administrador.'
            });
        }

        // 23 julio 2026 (bug real): esta ruta respondía 500 SIEMPRE, para
        // TODOS los canales del Grupo B -- el upsert original iba a la tabla
        // `bots` con una columna `provider` que NO existe en la base real
        // (confirmado: `column bots.provider does not exist`), y aunque
        // hubiera pasado, el `.catch()` encadenado sobre el builder de
        // tenant_channel_permissions tiraba TypeError igual. Ningún tenant
        // pudo activar Telegram/LINE/Discord/Kakao/Telnyx jamás por acá.
        // Se registra la activación donde el resto del código la busca de
        // verdad: whatsapp_sessions (deterministicamente por tenant+canal,
        // mismo patrón que /channel-credentials) + tenant_channel_permissions.
        const instanceId = `${channel}_${tenantId.substring(0, 8)}`;
        const { error } = await supabase.from('whatsapp_sessions').upsert({
            instance_id:  instanceId,
            session_id:   instanceId,
            key_type:     'metadata',
            key_id:       'status',
            value:        '{}',
            tenant_id:    tenantId,
            provider:     channel,
            status:       'online',
            company_name: `${channel.charAt(0).toUpperCase() + channel.slice(1)} Bot`,
            updated_at:   new Date().toISOString()
        }, { onConflict: 'instance_id' });

        if (error) {
            console.error('[ACTIVATE-CHANNEL] Error activating channel:', error);
            return res.status(500).json({ error: 'Error al activar canal en la base de datos' });
        }

        // Habilitar el permiso del canal (sin .catch() sobre el builder --
        // no existe ese método, tiraba TypeError; se chequea error normal).
        const { error: permErr } = await supabase.from('tenant_channel_permissions').upsert({
            tenant_id: tenantId,
            channel: channel,
            is_enabled: true
        }, { onConflict: 'tenant_id,channel' });
        if (permErr) console.warn('[ACTIVATE-CHANNEL] permissions upsert (no crítico):', permErr.message);

        const bot = { id: instanceId, instance_id: instanceId, provider: channel, status: 'active' };

        let activationPayload = {};

        if (channel === 'telegram') {
            const botUsername = (process.env.TELEGRAM_BOT_USERNAME || '').replace(/['"]/g, '').replace(/^@/, '').trim();
            if (!botUsername) {
                return res.status(503).json({ error: 'TELEGRAM_BOT_USERNAME no configurado' });
            }
            const startToken = createChannelStartToken({ tenantId, channel: 'telegram' });
            const deepLink = `https://t.me/${botUsername}?start=${encodeURIComponent(startToken)}`;
            activationPayload = {
                deepLink,
                qrData: deepLink,
                instructions: 'Compartí este link con tus clientes. Cuando lo abran, ALEX IO responderá con el conocimiento de tu negocio.',
            };
        }

        if (channel === 'line') {
            const lineId = process.env.LINE_CHANNEL_ID;
            if (!lineId) {
                return res.status(503).json({ error: 'LINE_CHANNEL_ID no configurado' });
            }
            activationPayload = {
                deepLink: `https://line.me/R/ti/p/@${lineId}`,
                qrUrl: `https://qr-official.line.me/gs/M_${lineId}_BW.png`,
                instructions: 'Compartí este QR con tus clientes para conectarse a tu bot de LINE.',
            };
        }

        if (channel === 'discord') {
            const appId = process.env.DISCORD_APPLICATION_ID;
            if (!appId) {
                return res.status(503).json({ error: 'DISCORD_APPLICATION_ID no configurado' });
            }
            activationPayload = {
                deepLink: `https://discord.com/api/oauth2/authorize?client_id=${appId}&permissions=2048&scope=bot`,
                instructions: 'Usá este link para agregar el bot a tu servidor de Discord.',
            };
        }

        res.json({
            success: true,
            bot,
            ...activationPayload,
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// POST /api/saas/support/ask
// El cliente pregunta al bot de soporte antes de abrir un ticket
router.post('/support/ask', aiEndpointLimiter, async (req, res) => {
    const { question, history } = req.body;
    const tenantId = req.tenant.id;

    if (!question?.trim()) {
        return res.status(400).json({ error: 'question es requerido' });
    }

    const SUPPORT_SYSTEM_PROMPT = `Sos el asistente de soporte técnico 
de ALEX IO, una plataforma de IA conversacional para WhatsApp y otros 
canales. Tu trabajo es responder dudas de los usuarios sobre cómo usar 
la plataforma.

Podés ayudar con:
- Cómo conectar WhatsApp, Telegram, Instagram, LINE, etc.
- Cómo crear y configurar bots
- Cómo usar campañas masivas
- Cómo ver leads y CRM
- Preguntas de facturación y planes
- Errores comunes y cómo resolverlos

Si la pregunta es sobre un problema técnico grave, un bug real, 
o algo que requiere acceso a la cuenta del usuario, respondé:
"ESCALATE: [descripción breve del problema]"
(solo esa línea, nada más)

También tenés que ESCALAR de inmediato (responder con "ESCALATE: [motivo]") si el usuario:
- Manifiesta no entender las explicaciones dadas ("no entiendo", "sigo sin entender", "explicame de nuevo", "no te entiendo", etc.)
- Expresa frustración, enojo o insatisfacción ("no funciona", "es una basura", "no me sirve de nada", "sigue fallando", etc.)
- Solicita de forma explícita hablar con soporte humano, hablar con un asesor, abrir un ticket o soporte técnico.

Si podés responder y resolver la duda, hacelo en máximo 3 oraciones claras y directas en español.
NO inventes información que no sabés con certeza.`;

    try {
        let anthropicMessages = [];
        if (Array.isArray(history) && history.length > 0) {
            // Map roles to 'user' and 'assistant'
            anthropicMessages = history.map(msg => ({
                // Acepta 'bot' (formato de CustomerSupport.jsx) y 'assistant'
                // (formato de WebChatWidget.jsx) -- los dos frontends que
                // llaman a este endpoint construyen el historial distinto.
                role: (msg.role === 'bot' || msg.role === 'assistant') ? 'assistant' : 'user',
                content: msg.content
            }));
            
            // Ensure the last message matches the current question
            const lastMsg = anthropicMessages[anthropicMessages.length - 1];
            if (lastMsg && lastMsg.role === 'user' && lastMsg.content !== question) {
                anthropicMessages.push({ role: 'user', content: question });
            } else if (!lastMsg || lastMsg.role !== 'user') {
                anthropicMessages.push({ role: 'user', content: question });
            }
        } else {
            anthropicMessages = [{ role: 'user', content: question }];
        }

        // Limit history to last 8 messages
        if (anthropicMessages.length > 8) {
            anthropicMessages = anthropicMessages.slice(-8);
        }
        
        // Anthropic requires the first message to be from 'user'
        while (anthropicMessages.length > 0 && anthropicMessages[0].role !== 'user') {
            anthropicMessages.shift();
        }
        
        // Ensure alternating user/assistant messages
        const finalMessages = [];
        for (const msg of anthropicMessages) {
            if (finalMessages.length === 0) {
                finalMessages.push(msg);
            } else {
                const prev = finalMessages[finalMessages.length - 1];
                if (prev.role !== msg.role) {
                    finalMessages.push(msg);
                } else {
                    prev.content += "\n" + msg.content;
                }
            }
        }

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': process.env.ANTHROPIC_API_KEY,
                'anthropic-version': '2023-06-01'
            },
            body: JSON.stringify({
                model: 'claude-haiku-4-5-20251001', // modelo más barato para soporte
                max_tokens: 300,
                messages: finalMessages.length > 0 ? finalMessages : [{ role: 'user', content: question }],
                system: SUPPORT_SYSTEM_PROMPT
            })
        });

        const data = await response.json();
        const answer = data.content?.[0]?.text || '';

        // Si la IA no pudo resolver, crear ticket automático
        if (answer.startsWith('ESCALATE:')) {
            const escalateReason = answer.replace('ESCALATE:', '').trim();
            
            // Fetch user info to get email and managed_by_partner_id.
            // 18 julio 2026: encadenar .catch() directo sobre el query
            // builder de supabase-js rompía SIEMPRE con "...catch is not
            // a function" -- no es una Promise real hasta que se resuelve
            // (mismo patrón de bug ya visto y corregido en /my-connectors,
            // sección 37 de CLAUDE.md). Esto hacía que /support/ask
            // devolviera 500 en el 100% de los casos donde la IA decidía
            // escalar a un ticket -- confirmado en vivo contra producción.
            let dbUser = null;
            try {
                const { data } = await supabase
                    .from('users')
                    .select('email, managed_by_partner_id')
                    .eq('id', tenantId)
                    .single();
                dbUser = data;
            } catch (dbErr) {
                console.warn('[Soporte] No se pudo leer datos del usuario para el ticket:', dbErr.message);
            }

            const { data: ticket, error } = await supabase
                .from('support_tickets')
                .insert({
                    tenant_id:  tenantId,
                    partner_id: dbUser?.managed_by_partner_id || null,
                    subject:    `Auto-escalado: ${question.slice(0, 80)}`,
                    message:    `Pregunta: ${question}\n\nMotivo: ${escalateReason}`,
                    priority:   'normal',
                    status:     'open'
                })
                .select()
                .single();

            if (error) {
                console.error('[Soporte] Error creando ticket:', error.message);
            }

            // 18 julio 2026: el insert viejo a lead_alerts nunca lo leía
            // nadie (GET /api/superadmin/alerts calcula sus alertas en vivo
            // desde otras tablas, jamás consulta lead_alerts) -- un ticket
            // podía quedar abierto indefinidamente sin que ningún humano se
            // enterara salvo que entrara a revisar la pestaña manualmente.
            // Reemplazado por un email real a los SuperAdmin configurados,
            // mismo helper que ya usan las alertas de lead caliente y de
            // escalado del agente de seguimiento.
            const requesterEmail = dbUser?.email || req.tenant.email || 'Usuario desconocido';
            const adminEmails = getConfiguredAdminEmails();
            if (adminEmails.length > 0) {
                await Promise.all(adminEmails.map(to => sendOwnerAlertEmail({
                    to,
                    subject: `🎫 Nuevo ticket de soporte — ${requesterEmail}`,
                    text: `Usuario: ${requesterEmail}\n\nPregunta: ${question}\n\nMotivo de escalado: ${escalateReason}\n\nTicket ID: ${ticket?.id || '(no se pudo crear -- revisar logs)'}\n\nRevisalo en SuperAdmin -> Control Center -> Tickets.`,
                }).catch(err => console.error('[Soporte] Error enviando email de alerta de ticket:', err.message))));
            } else {
                console.warn('[Soporte] Ticket creado pero SUPERADMIN_EMAILS está vacío -- nadie recibió notificación.');
            }

            return res.json({
                resolved: false,
                message: 'Esta consulta requiere atención del equipo de soporte. Ya abrimos un ticket por vos.',
                ticket_id: ticket?.id,
            });
        }

        res.json({ resolved: true, answer });
    } catch (err) {
        console.error('[SUPPORT AI] Error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

// GET /api/saas/partner-ai-costs
// El Partner ve costos de IA de todos sus clientes
router.get('/partner-ai-costs', async (req, res) => {
    const tenantId = req.tenant.id;
    const { period = 'month' } = req.query; // month | week | all

    // Verificar que este tenant ES un partner
    const { data: partner } = await supabase
        .from('partners')
        .select('id')
        .eq('user_id', tenantId)
        .single();

    if (!partner) {
        return res.status(403).json({ error: 'Solo los partners pueden ver estos datos' });
    }

    // Obtener todos los tenants gestionados por este partner
    const { data: managedTenants } = await supabase
        .from('users')
        .select('id, email, company_name')
        .eq('managed_by_partner_id', partner.id);

    if (!managedTenants?.length) {
        return res.json({ costs: [], total_usd: 0 });
    }

    const tenantIds = managedTenants.map(t => t.id);

    // Fecha de inicio según el período
    const since = new Date();
    if (period === 'month') since.setDate(1);
    if (period === 'week')  since.setDate(since.getDate() - 7);
    if (period === 'all')   since.setFullYear(2020);

    // Obtener costos de IA por tenant
    const { data: costs } = await supabase
        .from('ai_usage_logs')
        .select('tenant_id, cost_usd, tokens_in, tokens_out, provider, model, created_at')
        .in('tenant_id', tenantIds)
        .gte('created_at', since.toISOString());

    // Agrupar por tenant
    const costsByTenant = {};
    managedTenants.forEach(t => {
        costsByTenant[t.id] = {
            tenant_id:    t.id,
            company_name: t.company_name || t.email,
            cost_usd:     0,
            tokens_total: 0,
            messages:     0,
        };
    });

    (costs || []).forEach(log => {
        if (costsByTenant[log.tenant_id]) {
            costsByTenant[log.tenant_id].cost_usd     += log.cost_usd || 0;
            costsByTenant[log.tenant_id].tokens_total += (log.tokens_in || 0) + (log.tokens_out || 0);
            costsByTenant[log.tenant_id].messages     += 1;
        }
    });

    const result = Object.values(costsByTenant)
        .sort((a, b) => b.cost_usd - a.cost_usd); // ordenar por mayor gasto

    const totalUsd = result.reduce((sum, t) => sum + t.cost_usd, 0);

    res.json({
        period,
        costs: result,
        total_usd: Math.round(totalUsd * 10000) / 10000, // 4 decimales
        tenant_count: result.length,
    });
});

module.exports = router;



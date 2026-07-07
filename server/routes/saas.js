const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../services/supabaseClient');
const { redis, isRedisEnabled } = require('../services/redisService');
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

// SECURITY FIX (ISSUE-007): Never expose internal error details in production
const isDev = process.env.NODE_ENV !== 'production';
const safeError = (err) => isDev ? err.message : 'Error interno del servidor';


// ============================================
// GET ALL BOTS
// ============================================
router.get('/bots', async (req, res) => {
  try {
    console.log('📥 [GET BOTS] Request received');

    const { data, error } = await supabase
      .from('bots')
      .select(`
        id, bot_name, prompt, model, provider, status, whatsapp_number, phone_number_id, created_at, updated_at,
        bot_configs (id, bot_id, platform, status, config_json)
      `)
      .eq('tenant_id', req.tenant.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('❌ [GET BOTS] Supabase error:', error);
      throw error;
    }

    console.log(`✅ [GET BOTS] Found ${data?.length || 0} bots`);

    // DTO: Whitelist de campos seguros para no exponer credenciales
    const safeBots = (data || []).map(bot => {
      return {
        id: bot.id,
        bot_name: bot.bot_name,
        prompt: bot.prompt,
        model: bot.model,
        provider: bot.provider,
        status: bot.status,
        whatsapp_number: bot.whatsapp_number,
        phone_number_id: bot.phone_number_id,
        created_at: bot.created_at,
        updated_at: bot.updated_at,
        // Limpiar config_bots también con whitelist
        bot_configs: Array.isArray(bot.bot_configs) ? bot.bot_configs.map(cfg => {
          // SECURITY FIX: Sanitizar config_json de forma que no exponga API keys ni Access Tokens
          let safeConfigJson = {};
          if (cfg.config_json) {
              safeConfigJson = { ...cfg.config_json };
              delete safeConfigJson.api_key;
              delete safeConfigJson.access_token;
              delete safeConfigJson.verify_token;
          }
          return {
            id: cfg.id,
            bot_id: cfg.bot_id,
            platform: cfg.platform,
            status: cfg.status,
            config_json: safeConfigJson
          };
        }) : []
      };
    });

    res.json(safeBots);

  } catch (error) {
    console.error('💥 [GET BOTS] Fatal error:', error);
    res.status(500).json({ 
      error: error.message,
      details: error.details || 'Unknown error'
    });
  }
});

// ============================================
// CREATE BOT
// ============================================
router.post('/bots', async (req, res) => {
  try {
    const { 
      name, prompt, tone, industry, objective, 
      voice_enabled, translation_enabled, channel, 
      identity, strategy, tenant_id
    } = req.body;

    if (!name?.trim() || !prompt?.trim()) {
      return res.status(400).json({ 
        error: 'Missing required fields: name and prompt are required' 
      });
    }

    const tenantId = req.tenant.id;
    const { v4: uuidv4 } = require('uuid');
    const instanceId = uuidv4();
    
    const botData = {
      instance_id: instanceId,
      tenant_id: tenantId,
      name: name.trim(),
      prompt: prompt.trim(),
      tone: tone || 'professional',
      industry: industry || 'general',
      objective: objective || 'assist customers',
      voice_enabled: voice_enabled === true || voice_enabled === 'true',
      translation_enabled: translation_enabled === true || translation_enabled === 'true',
      channel: channel || 'whatsapp',
      status: 'active',
      created_at: new Date().toISOString()
    };

    console.log('[BOTS] Attempting to create bot:', { instanceId, tenantId, name: name.trim() });

    let { data: bot, error: botError } = await supabase
      .from('bots')
      .insert([{ ...botData, provider: channel || 'whatsapp' }])
      .select()
      .single();

    if (botError) {
      if (botError.message.includes('column') && (botError.message.includes('does not exist') || botError.message.includes('Could not find'))) {
        console.warn('[BOTS] Schema mismatch detected. Falling back to minimal insert...');
        const minimalData = {
          tenant_id: botData.tenant_id,
          name: botData.name,
          prompt: botData.prompt,
          status: 'active',
          created_at: botData.created_at
        };
        const { data: bot2, error: botError2 } = await supabase
          .from('bots')
          .insert([minimalData])
          .select()
          .single();
        
        if (botError2) {
          console.error('[BOTS] Minimal insert also failed:', botError2.message);
          return res.status(500).json({ error: 'Failed to create bot (schema error)', detail: botError2.message });
        }
        bot = bot2;
      } else {
        console.error('[BOTS] Create error:', botError.message);
        return res.status(500).json({ error: 'Failed to create bot', detail: botError.message });
      }
    }

    console.log('[BOTS] ✅ Bot created successfully:', bot.id);

    // Ensure we return a bot object that includes instance_id for the frontend
    const finalBot = { ...bot, instance_id: bot.instance_id || instanceId };

    // Optional: insert bot_configs (non-fatal)
    try {
      const configData = {
        bot_id: bot.id,
        tenant_id: tenantId,
        channel: channel || 'whatsapp',
        voice_model: (voice_enabled === true || voice_enabled === 'true') ? 'MINIMAX-ZH' : null,
        translation_enabled: translation_enabled === true || translation_enabled === 'true',
        config: { 
          identity: identity || name.trim(), 
          strategy: strategy || 'default'
        }
      };

      // Try with instance_id first
      const { error: configError } = await supabase
        .from('bot_configs')
        .insert([{ ...configData, instance_id: instanceId }]);

      if (configError) {
        if (configError.message.includes('column') && configError.message.includes('does not exist')) {
            // Fallback for bot_configs
            await supabase.from('bot_configs').insert([configData]);
        } else {
            console.warn('[BOT_CONFIG] Insert warning:', configError.message);
        }
      }
    } catch (configErr) {
      console.warn('[BOT_CONFIG] Exception (non-fatal):', configErr.message);
    }

    return res.status(201).json({ success: true, bot: finalBot });

  } catch (error) {
    console.error('[BOTS] Unexpected fatal error:', error.message);
    return res.status(500).json({ error: 'Internal server error', detail: error.message });
  }
});

// ============================================
// GET LEADS
// ============================================
router.get('/leads', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    const { temp, status } = req.query;
    let query = supabase.from('leads').select('*');
    if (tenantId) query = query.eq('tenant_id', tenantId);
    if (temp && temp !== 'all') query = query.eq('temperature', temp.toUpperCase());
    if (status && status !== 'all') query = query.eq('status', status.toUpperCase());
    
    // Paginación estricta para evitar bloqueos por sobrecarga
    const limit = parseInt(req.query.limit) || 50;
    const boundedLimit = Math.min(limit, 100); // Nunca devolver más de 100
    
    const { data, error } = await query
        .order('updated_at', { ascending: false })
        .limit(boundedLimit);
        
    if (error) throw error;
    const leads = (data || []).map(l => ({
      ...l,
      phone: l.phone || (l.remote_jid ? l.remote_jid.split('@')[0] : ''),
      temp: l.temperature || 'COLD',
      stage: l.stage || 'new'
    }));
    res.json({ leads });
  } catch (error) {
    console.error('[LEADS] Error:', error.message);
    res.status(500).json({ error: safeError(error) });
  }
});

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
// GET LEAD TAGS
// ============================================
router.get('/leads/tags', async (req, res) => {
  try {
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Auth required' });
    const { data, error } = await supabase.rpc('get_lead_tags', { p_tenant_id: tenantId });
    if (error) throw error;
    res.json({ tags: (data || []).map(r => r.tag) });
  } catch (error) {
    console.error('[LEADS_TAGS] Error:', error.message);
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

// ============================================
// UPDATE BOT (Consolidated & Hardened)
// ============================================
router.put('/bots/:id', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const botId = req.params.id;
    const updates = req.body;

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

    console.log(`[BOTS] 🔄 Updating bot ${botId} for tenant ${tenantId}`);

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
            console.warn('[BOTS] sin bot_configs correspondiente para instance_id:', botId, '— se omite el update de la tabla bots');
        } else {
            botUuid = bridgeConfig.bot_id;
        }
    } catch (e) {
        console.error('[BOTS] Exception buscando bot_configs:', e.message);
    }

    // 1. Update 'bots' table using UUID (Source of truth for profile)
    const botUpdate = {};
    if (updates.name) botUpdate.name = updates.name;
    if (updates.prompt) botUpdate.prompt = updates.prompt;
    if (updates.industry) botUpdate.industry = updates.industry;
    if (updates.objective) botUpdate.objective = updates.objective;
    if (updates.tone) botUpdate.tone = updates.tone;
    if (updates.status) botUpdate.status = updates.status;
    if (updates.target_language) botUpdate.target_language = updates.target_language;

    if (Object.keys(botUpdate).length > 0 && botUuid) {
        const { error: botErr } = await supabase
            .from('bots')
            .update(botUpdate)
            .eq('id', botUuid)
            .eq('tenant_id', tenantId);
        if (botErr) console.warn('[BOTS] bots table update failed:', botErr.message);
    }

    // 2. Update 'bot_configs' table
    const configUpdate = {};
    if (updates.prompt) configUpdate.custom_prompt = updates.prompt;
    if (updates.voice_enabled !== undefined) configUpdate.voice_enabled = updates.voice_enabled;
    if (updates.voice) configUpdate.voice_provider = updates.voice;
    if (updates.provider) configUpdate.provider = updates.provider;
    if (updates.target_language) configUpdate.target_language = updates.target_language;
    if (updates.discordToken) configUpdate.discord_token = updates.discordToken;
    if (updates.tiktokAccessToken) configUpdate.tiktok_token = updates.tiktokAccessToken;
    if (updates.tiktokSellerId) configUpdate.tiktok_seller_id = updates.tiktokSellerId;
    if (updates.manychatToken) configUpdate.manychat_token = updates.manychatToken;

    if (Object.keys(configUpdate).length > 0) {
        let payload = { ...configUpdate };
        for (let i = 0; i < 3; i++) {
            const { error: cfgErr } = await supabase.from('bot_configs').update(payload).eq('instance_id', botId);
            if (!cfgErr) break;
            const missing = cfgErr.message?.match(/column "([^"]+)"/i)?.[1] || cfgErr.message?.match(/Could not find the '([^']+)' column/i)?.[1];
            if (missing && payload[missing] !== undefined) {
                delete payload[missing];
            } else break;
        }
    }

    // 3. Update 'whatsapp_sessions' (Connection state)
    const sessionUpdate = {};
    if (updates.name) sessionUpdate.company_name = updates.name;
    if (updates.provider) sessionUpdate.provider = updates.provider;
    if (updates.prompt) sessionUpdate.custom_prompt = updates.prompt;
    if (updates.target_language) sessionUpdate.target_language = updates.target_language;

    // Handle CRM Connectors Encryption
    if (updates.hubspotAccessToken !== undefined || updates.ghlApiKey !== undefined) {
        const { data: sess } = await supabase.from('whatsapp_sessions').select('credentials_encrypted').eq('instance_id', botId).single();
        const { encrypt, decrypt } = require('../utils/encryptionHelper');
        let currentCreds = {};
        if (sess && sess.credentials_encrypted) {
            try { currentCreds = JSON.parse(decrypt(sess.credentials_encrypted)); } catch(e) {}
        }
        if (updates.hubspotAccessToken !== undefined) currentCreds.hubspotAccessToken = updates.hubspotAccessToken;
        if (updates.ghlApiKey !== undefined) currentCreds.ghlApiKey = updates.ghlApiKey;
        sessionUpdate.credentials_encrypted = encrypt(JSON.stringify(currentCreds));
    }

    if (Object.keys(sessionUpdate).length > 0) {
        let payload = { ...sessionUpdate };
        for (let i = 0; i < 3; i++) {
            const { error: sessErr } = await supabase.from('whatsapp_sessions').update(payload).eq('instance_id', botId).eq('tenant_id', tenantId);
            if (!sessErr) break;
            const missing = sessErr.message?.match(/column "([^"]+)"/i)?.[1] || sessErr.message?.match(/Could not find the '([^']+)' column/i)?.[1];
            if (missing && payload[missing] !== undefined) {
                delete payload[missing];
            } else break;
        }
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[BOTS] Fatal update error:', error.message);
    res.status(500).json({ error: safeError(error) });
  }
});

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
// GET CHANNEL CREDENTIALS (Generic — used to retrieve credentials by provider)
// ============================================
router.get('/channel-credentials/:provider', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const provider = req.params.provider;

    const { data, error } = await supabase
      .from('whatsapp_sessions')
      .select('value')
      .eq('tenant_id', tenantId)
      .eq('provider', provider)
      .maybeSingle();

    if (error) throw error;

    if (data && data.value) {
      // The value is stored as a JSON string
      const credentials = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
      return res.json({ credentials });
    }

    res.json({ credentials: null });
  } catch (err) {
    console.error('[GET-CHANNEL-CREDS] Error:', err.message);
    res.status(500).json({ error: 'Error al obtener credenciales' });
  }
});

// ============================================
// SAVE CHANNEL CREDENTIALS (Generic — used by TikTok, Discord, 360Dialog UIs)
// ============================================
router.post('/channel-credentials', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { provider, credentials } = req.body;

    if (!provider || !credentials) {
      return res.status(400).json({ error: 'provider and credentials are required' });
    }

    const { v4: uuidv4 } = require('uuid');
    const instanceId = `${provider}_${tenantId.substring(0, 8)}_${Date.now()}`;

    // Upsert into whatsapp_sessions as the unified session store
    const { error } = await supabase
      .from('whatsapp_sessions')
      .upsert({
        instance_id:   instanceId,
        session_id:    instanceId,
        key_type:      'metadata',
        key_id:        'status',
        value:         JSON.stringify(credentials),
        tenant_id:     tenantId,
        provider:      provider,
        status:        'online',
        company_name:  `${provider.toUpperCase()} Channel`,
        updated_at:    new Date().toISOString()
      }, { onConflict: 'instance_id' });

    if (error) {
      console.error(`[CHANNEL-CREDS] Error saving ${provider} credentials:`, error.message);
      return res.status(500).json({ error: 'Error al guardar credenciales' });
    }

    console.log(`[CHANNEL-CREDS] ✅ ${provider} credentials saved for tenant ${tenantId.substring(0, 8)}...`);
    res.json({ success: true, instanceId });
  } catch (err) {
    console.error('[CHANNEL-CREDS] Error:', err.message);
    res.status(500).json({ error: 'Error interno' });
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
    res.status(500).json({ error: error.message || 'Error procesando archivo' });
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
    res.status(500).json({ error: err.message });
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
    res.status(500).json({ error: e.message });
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
    res.status(500).json({ error: e.message });
  }
});

// Get weekly predictive report
router.get('/conversation-analyses/report', async (req, res) => {
  try {
    const report = await analysisService.getWeeklyReport(req.tenant.id);
    res.json({ success: true, report });
  } catch (e) {
    res.status(500).json({ error: e.message });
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
    res.status(500).json({ error: e.message });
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
    res.status(500).json({ error: e.message });
  }
});

// ============================================
// MY CONNECTORS (TENANT OVERVIEW)
// ============================================
router.get('/my-connectors', async (req, res) => {
    const tenantId = req.tenant.id;
    try {
        const { data: bots } = await supabase
            .from('bots')
            .select('provider, status, name, updated_at')
            .eq('tenant_id', tenantId);

        const { data: connectors } = await supabase
            .from('connector_status')
            .select('*')
            .eq('tenant_id', tenantId)
            .catch(() => ({ data: [] }));

        const { data: permissions } = await supabase
            .from('tenant_channel_permissions')
            .select('*')
            .eq('tenant_id', tenantId)
            .catch(() => ({ data: [] }));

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
            { id: 'qq',         name: 'QQ',           icon: '🐧', docs: true  },
            { id: 'discord',    name: 'Discord',      icon: '🎮', docs: false, coming_soon: true },
            { id: 'tiktok',     name: 'TikTok',       icon: '🎵', docs: false, coming_soon: true },
        ];

        const alwaysEnabled = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'];

        const result = CHANNELS.map(ch => {
            const bot  = (bots || []).find(b => b.provider === ch.id);
            const conn = (connectors || []).find(c => c.channel === ch.id);
            const perm = (permissions || []).find(p => p.channel === ch.id);
            
            const is_enabled = alwaysEnabled.includes(ch.id) ? true : (perm ? perm.is_enabled : false);

            let status = 'not_configured';
            if (ch.coming_soon) status = 'coming_soon';
            else if (!is_enabled) status = 'disabled';
            else if (bot)  status = 'connected';
            else if (conn) status = conn.status;

            return {
                ...ch,
                status,
                is_enabled,
                bot_name:      bot?.name || null,
                last_activity: conn?.last_activity || bot?.updated_at || null,
                messages_today: conn?.messages_today || 0,
                error:         conn?.error_message || null,
            };
        });

        res.json({ connectors: result });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ============================================
// AVAILABLE CHANNELS & ACTIVATION (SaaS v5)
// ============================================
router.get('/available-channels', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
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

        // Ver cuáles tiene activados este tenant en la tabla bots o permisos
        const { data: perms } = await supabase
            .from('tenant_channel_permissions')
            .select('*')
            .eq('tenant_id', tenantId)
            .catch(() => ({ data: [] }));

        const permMap = {};
        (perms || []).forEach(p => { permMap[p.channel] = p.is_enabled || p.enabled; });

        // También ver si ya creó un bot en 'bots'
        const { data: bots } = await supabase
            .from('bots')
            .select('provider, status')
            .eq('tenant_id', tenantId)
            .catch(() => ({ data: [] }));
        const botMap = {};
        (bots || []).forEach(b => { botMap[b.provider] = b.status === 'active' || b.status === 'online' || b.status === 'connected'; });

        const channels = [
            // Canales siempre activos
            ...ALWAYS_ON.map(ch => ({
                id: ch, always_on: true,
                available: true, activated: true,
                ui_status: 'active',
            })),
            // Canales avanzados
            ...Object.entries(GATED).map(([ch, globalConfigured]) => {
                const isActivated = botMap[ch] || permMap[ch] || false;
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
            { id: 'tiktok', always_on: false, available: false, activated: false, ui_status: 'coming_soon', lock_message: '🔒 Próximamente' }
        ];

        res.json({ channels });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.post('/channels/:channel/activate', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { channel } = req.params;
        const GATED = ['telegram','line','discord','kakao','telnyx'];

        if (!GATED.includes(channel)) {
            return res.status(400).json({ error: 'Canal no válido' });
        }

        // Verificar que el SuperAdmin lo habilitó en variables globales
        const globalConfigured = {
            telegram: !!process.env.TELEGRAM_BOT_TOKEN,
            line:     !!(process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.LINE_CHANNEL_SECRET),
            discord:  !!(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_PUBLIC_KEY),
            kakao:    !!process.env.KAKAO_REST_API_KEY,
            telnyx:   !!process.env.TELNYX_API_KEY,
        }[channel];

        if (!globalConfigured) {
            return res.status(403).json({
                error: 'Este canal aún no ha sido configurado globalmente por el administrador.'
            });
        }

        // Crear el bot en la tabla bots para este tenant
        const { data: bot, error } = await supabase.from('bots').upsert({
            tenant_id: tenantId,
            provider: channel,
            name: `${channel.charAt(0).toUpperCase() + channel.slice(1)} Bot`,
            status: 'active',
            updated_at: new Date().toISOString()
        }, { onConflict: 'tenant_id,provider' }).select().single();

        if (error) {
            console.error('[ACTIVATE-CHANNEL] Error upserting bot:', error);
            return res.status(500).json({ error: 'Error al activar canal en la base de datos' });
        }

        // También habilitar en tenant_channel_permissions si existe esa tabla
        await supabase.from('tenant_channel_permissions').upsert({
            tenant_id: tenantId,
            channel: channel,
            is_enabled: true
        }, { onConflict: 'tenant_id,channel' }).catch(() => {});

        let activationPayload = {};

        if (channel === 'telegram') {
            const botUsername = process.env.TELEGRAM_BOT_USERNAME;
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
        res.status(500).json({ error: e.message });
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
                role: msg.role === 'bot' ? 'assistant' : 'user',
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
            
            // Fetch user info to get email and managed_by_partner_id
            const { data: dbUser } = await supabase
                .from('users')
                .select('email, managed_by_partner_id')
                .eq('id', tenantId)
                .single()
                .catch(() => ({ data: null }));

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

            // Notificar al SuperAdmin via lead_alerts
            await supabase.from('lead_alerts').insert({
                tenant_id: 'superadmin',
                type:      'new_support_ticket',
                message:   `🎫 Nuevo ticket de soporte de ${dbUser?.email || req.tenant.email || 'Usuario'}: ${question.slice(0, 100)}`
            }).catch(() => {});

            return res.json({
                resolved: false,
                message: 'Esta consulta requiere atención del equipo de soporte. Ya abrimos un ticket por vos.',
                ticket_id: ticket?.id,
            });
        }

        res.json({ resolved: true, answer });
    } catch (err) {
        console.error('[SUPPORT AI] Error:', err.message);
        res.status(500).json({ error: err.message });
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



/**
 * ManyChat Bridge — Public Webhook Endpoint
 * 
 * Receives messages from ManyChat (Instagram/Facebook), processes them
 * through ALEX IO's AI brain, and returns responses in ManyChat v2 format.
 * 
 * Authentication: Bearer token per-tenant (NOT authenticateTenant middleware)
 * Rate limit: 30 req/min per token
 */
const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const { generateResponse } = require('../services/alexBrain');
const { processLeadAsync } = require('../services/leadProcessor');
const { checkMessageLimit } = require('../middleware/messageLimit');
const { encrypt } = require('../utils/encryptionHelper');
const {
  appendOAuthResult,
  getFrontendBaseUrl,
  getManychatClientId,
  getManychatClientSecret,
  getRedirectUri,
  verifyOAuthState
} = require('../utils/manychatOAuth');

// ── Constantes ────────────────────────────────────────────────
const MAX_HISTORY_MESSAGES = 10;
const MAX_RESPONSE_LENGTH  = 640;  // ManyChat text bubble limit
const MANYCHAT_TIMEOUT_MS  = 25000; // ManyChat cuts at 30s

// ── In-memory rate limiter (per token) ────────────────────────
const tokenBuckets = new Map();
const RATE_LIMIT_MAX = 30;       // max requests
const RATE_LIMIT_WINDOW = 60000; // per 1 minute

function checkRateLimit(token) {
  const tokenShort = token.substring(0, 12);
  const now = Date.now();
  let bucket = tokenBuckets.get(tokenShort);
  if (!bucket || now - bucket.windowStart > RATE_LIMIT_WINDOW) {
    bucket = { count: 0, windowStart: now };
    tokenBuckets.set(tokenShort, bucket);
  }
  bucket.count++;
  return bucket.count <= RATE_LIMIT_MAX;
}

// ── Middleware: autenticación por token ALEX_ ─────────────────
async function authenticateManychatToken(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.replace('Bearer ', '').trim();

  if (!token || !token.startsWith('ALEX_')) {
    return res.status(401).json(manychatError('Token de ALEX IO no proporcionado o formato inválido.'));
  }

  // Rate limit check
  if (!checkRateLimit(token)) {
    return res.status(429).json(manychatError('Demasiadas solicitudes. Esperá un momento e intentá de nuevo.'));
  }

  try {
    const { data: tenant, error } = await supabase
      .from('users')
      .select('id, email, company_name, plan, subscription_status, monthly_messages_used, monthly_message_limit')
      .eq('manychat_api_token', token)
      .maybeSingle();

    if (error || !tenant) {
      console.warn(`[MANYCHAT] ❌ Token inválido: ${token.substring(0, 12)}...`);
      return res.status(401).json(manychatError('Token inválido. Verificá tu configuración en el panel de ALEX IO.'));
    }

    if (tenant.subscription_status === 'suspended' || tenant.subscription_status === 'expired') {
      return res.status(402).json(manychatError('Tu suscripción de ALEX IO está inactiva. Actualizá tu plan en alexio.online'));
    }

    if (tenant.monthly_message_limit && tenant.monthly_messages_used >= tenant.monthly_message_limit) {
      return res.status(429).json(manychatError('Límite mensual de mensajes alcanzado. Actualizá tu plan en alexio.online'));
    }

    req.tenant = tenant;
    next();
  } catch (err) {
    console.error('[MANYCHAT] Auth error:', err.message);
    return res.status(500).json(manychatError('Error interno de autenticación.'));
  }
}

// ── Helper: formato de error compatible con ManyChat v2 ──────
function manychatError(message) {
  return {
    version: 'v2',
    content: {
      messages: [{ type: 'text', text: `⚠️ ${message}` }]
    }
  };
}

// ── Helper: dividir respuesta larga en múltiples burbujas ────
function formatToManychatMessages(text) {
  if (!text) return [{ type: 'text', text: 'Gracias por tu mensaje.' }];
  if (text.length <= MAX_RESPONSE_LENGTH) {
    return [{ type: 'text', text }];
  }
  // Split by paragraphs or sentence boundaries for cleaner bubbles
  const parts = text.match(/.{1,640}(\s|$)/gs) || [text];
  return parts
    .map(part => ({ type: 'text', text: part.trim() }))
    .filter(m => m.text.length > 0);
}

// ── Cargar historial de conversación ─────────────────────────
async function loadConversationHistory(tenantId, subscriberId) {
  try {
    const { data } = await supabase
      .from('messages')
      .select('direction, content, created_at')
      .eq('tenant_id', tenantId)
      .eq('remote_jid', `manychat_${subscriberId}`)
      .order('created_at', { ascending: false })
      .limit(MAX_HISTORY_MESSAGES);

    if (!data || data.length === 0) return [];

    return data.reverse().map(m => ({
      role:    m.direction === 'INBOUND' ? 'user' : 'assistant',
      content: m.content
    }));
  } catch (e) {
    console.warn('[MANYCHAT] Error loading history:', e.message);
    return [];
  }
}

// ── Guardar mensaje en historial ──────────────────────────────
async function saveMessage(tenantId, instanceId, subscriberId, content, direction) {
  try {
    await supabase.from('messages').insert({
      instance_id:  instanceId || `manychat_${tenantId}`,
      tenant_id:    tenantId,
      remote_jid:   `manychat_${subscriberId}`,
      direction,
      message_type: 'text',
      content,
      translation_model: 'manychat_bridge',
      created_at:   new Date().toISOString()
    });
  } catch (e) {
    console.warn('[MANYCHAT] Error saving message:', e.message);
  }
}

// ── Resolver instancia activa del tenant ──────────────────────
async function resolveInstance(tenantId) {
  try {
    const selectFields = 'instance_id, custom_prompt, company_name';
    const { data: manychatSession, error: manychatError } = await supabase
      .from('whatsapp_sessions')
      .select(selectFields)
      .eq('tenant_id', tenantId)
      .eq('provider', 'manychat')
      .eq('status', 'online')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!manychatError && manychatSession) return manychatSession;

    const { data } = await supabase
      .from('whatsapp_sessions')
      .select(selectFields)
      .eq('tenant_id', tenantId)
      .eq('status', 'online')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return data;
  } catch (e) {
    console.warn('[MANYCHAT] Error resolving instance:', e.message);
    return null;
  }
}

// ── Upsert conversación ManyChat ──────────────────────────────
async function upsertConversation(tenantId, subscriberId, channel, firstName, lastName) {
  try {
    // First try to update existing
    const { data: existing } = await supabase
      .from('manychat_conversations')
      .select('id, message_count')
      .eq('tenant_id', tenantId)
      .eq('subscriber_id', subscriberId)
      .maybeSingle();

    if (existing) {
      await supabase.from('manychat_conversations')
        .update({
          message_count:   (existing.message_count || 0) + 1,
          last_message_at: new Date().toISOString(),
          first_name:      firstName || undefined,
          last_name:       lastName  || undefined,
          channel:         channel   || undefined
        })
        .eq('id', existing.id);
    } else {
      await supabase.from('manychat_conversations').insert({
        tenant_id:       tenantId,
        subscriber_id:   subscriberId,
        channel:         channel || 'instagram',
        first_name:      firstName || null,
        last_name:       lastName  || null,
        message_count:   1,
        last_message_at: new Date().toISOString()
      });
    }
  } catch (e) {
    console.warn('[MANYCHAT] Error upsert conversation:', e.message);
  }
}

// ══════════════════════════════════════════════════════════════
// POST /api/manychat/respond — Main webhook endpoint
// ══════════════════════════════════════════════════════════════
router.post('/respond', authenticateManychatToken, async (req, res) => {
  const timeout = setTimeout(() => {
    if (!res.headersSent) {
      console.warn('[MANYCHAT] ⏱️ Timeout reached, sending fallback response');
      res.json({
        version: 'v2',
        content: {
          messages: [{ type: 'text', text: 'Estoy procesando tu consulta, escribime nuevamente en un momento. 🙏' }]
        }
      });
    }
  }, MANYCHAT_TIMEOUT_MS);

  try {
    const {
      subscriber_id,
      first_name,
      last_name,
      last_input,
      channel = 'instagram'
    } = req.body;

    const tenantId = req.tenant.id;

    // Validate minimum fields
    if (!subscriber_id || !last_input?.trim()) {
      clearTimeout(timeout);
      return res.json(manychatError('Mensaje vacío o subscriber_id faltante.'));
    }

    console.log(`[MANYCHAT] 📩 Tenant: ${tenantId.substring(0, 8)}... | Sub: ${subscriber_id} | Canal: ${channel} | Msg: "${last_input.slice(0, 80)}"`);

    // 1. Resolve bot instance
    const session = await resolveInstance(tenantId);

    // 2. Load conversation history
    const history = await loadConversationHistory(tenantId, subscriber_id);

    // 3. Upsert conversation record
    upsertConversation(tenantId, subscriber_id, channel, first_name, last_name);

    // 4. Check message limit (atomic increment via RPC)
    const limitCheck = await checkMessageLimit(tenantId, 'manychat');
    if (!limitCheck.allowed) {
      clearTimeout(timeout);
      return res.json(manychatError(limitCheck.message || 'Límite mensual de mensajes alcanzado. Actualizá tu plan en alexio.online'));
    }

    // 5. Save inbound message
    saveMessage(tenantId, session?.instance_id, subscriber_id, last_input, 'INBOUND');

    // 5. Generate AI response via alexBrain
    const aiResult = await generateResponse({
      message: last_input,
      history,
      botConfig: {
        tenantId,
        instanceId:    session?.instance_id,
        companyName:   session?.company_name || req.tenant.company_name || 'ALEX IO',
        customPrompt:  session?.custom_prompt || '',
        channel:       'manychat',
        remoteJid:     `manychat_${subscriber_id}`,
        subscriberName: first_name ? `${first_name} ${last_name || ''}`.trim() : null,
        plan:          req.tenant.plan
      },
      isAudio: false
    });

    const responseText = aiResult?.text?.trim() || 'Gracias por tu mensaje, te respondo enseguida. 🙌';

    // 6. Save outbound response
    saveMessage(tenantId, session?.instance_id, subscriber_id, responseText, 'OUTBOUND');

    // Note: message counter was already atomically incremented by checkMessageLimit above

    // 8. Lead scoring in background (non-blocking)
    setImmediate(() => {
      try {
        const remoteJid = `manychat_${subscriber_id}`;
        const fullHistory = [
          ...history,
          { role: 'user', content: last_input },
          { role: 'assistant', content: responseText }
        ];
        processLeadAsync(tenantId, session?.instance_id, remoteJid, fullHistory)
          .catch(e => console.warn('[MANYCHAT] Lead scoring non-critical error:', e.message));
      } catch (e) {
        // Non-critical
      }
    });

    // 9. Return ManyChat v2 response
    clearTimeout(timeout);
    if (!res.headersSent) {
      res.json({
        version: 'v2',
        content: {
          messages: formatToManychatMessages(responseText)
        }
      });
    }

    console.log(`[MANYCHAT] ✅ Response sent to ${subscriber_id}: "${responseText.slice(0, 60)}..."`);

  } catch (err) {
    clearTimeout(timeout);
    console.error('[MANYCHAT] ❌ Error in /respond:', err.message);
    if (!res.headersSent) {
      res.json(manychatError('Ocurrió un error interno. Por favor intentá nuevamente.'));
    }
  }
});

// ══════════════════════════════════════════════════════════════
// GET /api/manychat/oauth/callback — ManyChat OAuth redirect handler
// ══════════════════════════════════════════════════════════════
const axios = require('axios');

router.get('/oauth/callback', async (req, res) => {
  const { code, error: oauthError, state } = req.query;

  if (oauthError || !code) {
    console.error('[MANYCHAT-OAUTH] Error or missing code:', oauthError || 'no code');
    const frontendBase = getFrontendBaseUrl(req);
    return res.redirect(appendOAuthResult(frontendBase, '/?manychat=error', {
      manychat: 'error',
      reason: oauthError || 'no_code'
    }));
  }

  try {
    const oauthState = verifyOAuthState(state);
    const frontendBase = getFrontendBaseUrl(req);
    const clientId = getManychatClientId();
    const clientSecret = getManychatClientSecret();
    const redirectUri = getRedirectUri(req);

    if (!clientId || !clientSecret) {
      console.error('[MANYCHAT-OAUTH] Missing MANYCHAT_CLIENT_ID or MANYCHAT_CLIENT_SECRET');
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        manychat: 'error',
        reason: 'server_config'
      }));
    }

    // Exchange authorization code for access token
    const tokenRes = await axios.post('https://api.manychat.com/oauth/token', {
      client_id:     clientId,
      client_secret: clientSecret,
      grant_type:    'authorization_code',
      code,
      redirect_uri:  redirectUri
    }, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 15000
    });

    const { access_token, token_type, expires_in } = tokenRes.data;

    if (!access_token) {
      console.error('[MANYCHAT-OAUTH] No access_token in response:', tokenRes.data);
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        manychat: 'error',
        reason: 'no_token'
      }));
    }

    // Fetch ManyChat account info to identify the page
    const accountRes = await axios.get('https://api.manychat.com/fb/page/getInfo', {
      headers: { 'Authorization': `Bearer ${access_token}` },
      timeout: 10000
    });

    const pageInfo = accountRes.data?.data;
    console.log(`[MANYCHAT-OAUTH] ✅ Connected to page: ${pageInfo?.name || 'Unknown'} (ID: ${pageInfo?.id || 'N/A'})`);

    // Store the ManyChat access token in whatsapp_sessions for multi-tenant resolution
    const { supabaseAdmin } = require('../services/supabaseClient');
    const db = supabaseAdmin || supabase;
    const pageId = pageInfo?.id ? String(pageInfo.id) : `unknown_${Date.now()}`;
    const instanceId = `manychat_${oauthState.tenantId}_${pageId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const encryptedToken = encrypt(access_token);

    const { error: saveError } = await db.from('whatsapp_sessions').upsert({
      instance_id:          instanceId,
      session_id:           instanceId,
      key_type:             'metadata',
      key_id:               'status',
      value:                JSON.stringify({ manychat_access_token: encryptedToken, encrypted: true, expires_in, token_type }),
      tenant_id:            oauthState.tenantId,
      owner_email:          oauthState.email,
      provider:             'manychat',
      status:               'online',
      company_name:         pageInfo?.name || 'ManyChat Page',
      external_mapping_key: pageId,
      meta_access_token:    encryptedToken,
      updated_at:           new Date().toISOString()
    }, { onConflict: 'instance_id' });

    if (saveError) {
      console.error('[MANYCHAT-OAUTH] Session save failed:', saveError.message);
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        manychat: 'error',
        reason: 'save_failed'
      }));
    }

    console.log(`[MANYCHAT-OAUTH] ✅ Session saved: ${instanceId}`);

    // Redirect back to dashboard with success
    res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
      manychat: 'success',
      page: pageInfo?.name || 'Connected'
    }));

  } catch (err) {
    const detail = err.response?.data?.message || err.message;
    console.error('[MANYCHAT-OAUTH] Token exchange failed:', detail);
    const frontendBase = getFrontendBaseUrl(req);
    res.redirect(appendOAuthResult(frontendBase, '/?manychat=error', {
      manychat: 'error',
      reason: detail
    }));
  }
});

// ══════════════════════════════════════════════════════════════
// GET /api/manychat/health — Health check for ManyChat config test
// ══════════════════════════════════════════════════════════════
router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ALEX IO ManyChat Bridge',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

module.exports = router;

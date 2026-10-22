/**
 * server/routes/saas/channelCredentialsRoutes.js
 * Extraído de routes/saas.js (refactor de estructura, task de archivos
 * monolíticos -- CLAUDE.md, lote verde). Cero cambio de comportamiento.
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const { isChannelAllowedForPlan } = require('../../utils/planChannelGate');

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

    const { encrypt, decrypt } = require('../../utils/encryptionHelper');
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

module.exports = router;

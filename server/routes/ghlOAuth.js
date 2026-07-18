/**
 * GHL OAuth Callback — Public route (GoHighLevel redirects the browser here
 * directly, no JWT). Exchanges the authorization code for a token, merges
 * the credentials into whatsapp_sessions for the instance in the signed
 * state, and redirects back to the frontend.
 */
const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { encrypt, decrypt } = require('../utils/encryptionHelper');
const {
  appendOAuthResult,
  getFrontendBaseUrl,
  getGhlClientId,
  getGhlClientSecret,
  getRedirectUri,
  verifyOAuthState
} = require('../utils/ghlOAuth');

const TOKEN_URL = 'https://services.leadconnectorhq.com/oauth/token';

// ══════════════════════════════════════════════════════════════
// GET /api/ghl/oauth/callback — GHL OAuth redirect handler
// ══════════════════════════════════════════════════════════════
router.get('/oauth/callback', async (req, res) => {
  const { code, error: oauthError, state } = req.query;

  if (oauthError || !code) {
    console.error('[GHL-OAUTH] Error o falta el code:', oauthError || 'no code');
    const frontendBase = getFrontendBaseUrl(req);
    return res.redirect(appendOAuthResult(frontendBase, '/?ghl=error', {
      ghl: 'error',
      reason: oauthError || 'no_code'
    }));
  }

  let oauthState;
  try {
    oauthState = verifyOAuthState(state);
  } catch (err) {
    console.error('[GHL-OAUTH] State inválido:', err.message);
    const frontendBase = getFrontendBaseUrl(req);
    return res.redirect(appendOAuthResult(frontendBase, '/?ghl=error', {
      ghl: 'error',
      reason: 'invalid_state'
    }));
  }

  const frontendBase = getFrontendBaseUrl(req);

  try {
    const clientId = getGhlClientId();
    const clientSecret = getGhlClientSecret();

    if (!clientId || !clientSecret) {
      console.error('[GHL-OAUTH] Falta GHL_CLIENT_ID o GHL_CLIENT_SECRET');
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        ghl: 'error',
        reason: 'server_config'
      }));
    }

    // Verify the instance belongs to the tenant in the signed state, BEFORE touching anything
    const db = supabaseAdmin || supabase;
    const { data: ownedSession, error: ownershipError } = await db
      .from('whatsapp_sessions')
      .select('instance_id, credentials_encrypted')
      .eq('instance_id', oauthState.instanceId)
      .eq('tenant_id', oauthState.tenantId)
      .maybeSingle();

    if (ownershipError || !ownedSession) {
      console.error('[GHL-OAUTH] Instancia no encontrada o no pertenece al tenant');
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        ghl: 'error',
        reason: 'instance_not_found'
      }));
    }

    // Exchange authorization code for access token
    const tokenRes = await axios.post(TOKEN_URL, new URLSearchParams({
      client_id:     clientId,
      client_secret: clientSecret,
      grant_type:    'authorization_code',
      code,
      user_type:     'Location',
      redirect_uri:  getRedirectUri(req)
    }), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 15000
    });

    const { access_token, refresh_token, expires_in, locationId } = tokenRes.data;

    if (!access_token) {
      console.error('[GHL-OAUTH] No vino access_token en la respuesta:', tokenRes.data);
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        ghl: 'error',
        reason: 'no_token'
      }));
    }

    // Merge into existing credentials_encrypted — never overwrite the whole blob
    let currentCreds = {};
    if (ownedSession.credentials_encrypted) {
      try {
        currentCreds = JSON.parse(decrypt(ownedSession.credentials_encrypted));
      } catch (e) {
        console.warn('[GHL-OAUTH] No se pudieron desencriptar las credenciales existentes:', e.message);
      }
    }

    currentCreds.ghlAccessToken    = access_token;
    currentCreds.ghlRefreshToken   = refresh_token || currentCreds.ghlRefreshToken;
    currentCreds.ghlTokenExpiresAt = Date.now() + (Number(expires_in || 0) * 1000);
    currentCreds.ghlLocationId     = locationId || currentCreds.ghlLocationId;

    const { error: saveError } = await db
      .from('whatsapp_sessions')
      .update({ credentials_encrypted: encrypt(JSON.stringify(currentCreds)) })
      .eq('instance_id', oauthState.instanceId)
      .eq('tenant_id', oauthState.tenantId);

    if (saveError) {
      console.error('[GHL-OAUTH] Falló el guardado de credenciales:', saveError.message);
      return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
        ghl: 'error',
        reason: 'save_failed'
      }));
    }

    console.log(`[GHL-OAUTH] ✅ Credenciales guardadas para instancia ${oauthState.instanceId}`);

    res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
      ghl: 'success'
    }));

  } catch (err) {
    const detail = err.response?.data?.message || err.message;
    console.error('[GHL-OAUTH] Token exchange failed:', detail);
    res.redirect(appendOAuthResult(frontendBase, oauthState?.returnTo || '/?ghl=error', {
      ghl: 'error',
      reason: detail
    }));
  }
});

module.exports = router;

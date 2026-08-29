/**
 * Zernio OAuth Callback -- ruta pública (Zernio redirige el navegador acá
 * directo, sin JWT). Lee `connected`/`accountId`/`username` que Zernio
 * agrega a nuestro redirect_url en modo estándar (confirmado en el spec
 * real, ver utils/zernioConnect.js), verifica nuestro `zstate` firmado, y
 * guarda la conexión en whatsapp_sessions -- mismo patrón que
 * routes/ghlOAuth.js.
 */
const express = require('express');
const router = express.Router();

const { supabase, supabaseAdmin } = require('../services/supabaseClient');
const { encrypt, decrypt } = require('../utils/encryptionHelper');
const {
    appendOAuthResult,
    getFrontendBaseUrl,
    verifyOAuthState
} = require('../utils/zernioConnect');

// ══════════════════════════════════════════════════════════════
// GET /api/zernio/oauth/callback
// ══════════════════════════════════════════════════════════════
router.get('/oauth/callback', async (req, res) => {
    const { zstate, connected, accountId, username, error: zernioError } = req.query;
    const frontendBase = getFrontendBaseUrl(req);

    let oauthState;
    try {
        oauthState = verifyOAuthState(zstate);
    } catch (err) {
        console.error('[ZERNIO-OAUTH] State inválido:', err.message);
        return res.redirect(appendOAuthResult(frontendBase, '/?zernio=error', {
            zernio: 'error',
            reason: 'invalid_state'
        }));
    }

    if (zernioError || !accountId) {
        console.error('[ZERNIO-OAUTH] Error o falta accountId:', zernioError || 'no accountId');
        return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
            zernio: 'error',
            reason: zernioError || 'no_account_id'
        }));
    }

    if (connected && connected !== oauthState.platform) {
        console.warn(`[ZERNIO-OAUTH] platform de vuelta (${connected}) no coincide con el pedido (${oauthState.platform})`);
    }

    const db = supabaseAdmin || supabase;
    const provider = `zernio_${oauthState.platform}`;

    try {
        // Verificar pertenencia de nuevo (además del check en /oauth/start,
        // por si la instancia se borró/movió mientras el usuario estaba en
        // el popup de Meta), y traer credenciales existentes para mergear
        // sin pisar otros campos.
        const { data: ownedSession, error: ownershipError } = await db
            .from('whatsapp_sessions')
            .select('instance_id, credentials_encrypted')
            .eq('instance_id', oauthState.instanceId)
            .eq('tenant_id', oauthState.tenantId)
            .maybeSingle();

        if (ownershipError || !ownedSession) {
            console.error('[ZERNIO-OAUTH] Instancia no encontrada o no pertenece al tenant');
            return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
                zernio: 'error',
                reason: 'instance_not_found'
            }));
        }

        let currentCreds = {};
        if (ownedSession.credentials_encrypted) {
            try {
                currentCreds = JSON.parse(decrypt(ownedSession.credentials_encrypted));
            } catch (e) {
                console.warn('[ZERNIO-OAUTH] No se pudieron desencriptar las credenciales existentes:', e.message);
            }
        }

        currentCreds.zernioAccountId = accountId;
        currentCreds.zernioPlatform = oauthState.platform;
        currentCreds.zernioUsername = username || currentCreds.zernioUsername || null;

        const { error: saveError } = await db
            .from('whatsapp_sessions')
            .update({
                credentials_encrypted: encrypt(JSON.stringify(currentCreds)),
                provider,
                status: 'online',
                external_mapping_key: accountId,
                updated_at: new Date().toISOString()
            })
            .eq('instance_id', oauthState.instanceId)
            .eq('tenant_id', oauthState.tenantId);

        if (saveError) {
            console.error('[ZERNIO-OAUTH] Falló el guardado de la conexión:', saveError.message);
            return res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
                zernio: 'error',
                reason: 'save_failed'
            }));
        }

        console.log(`[ZERNIO-OAUTH] ✅ ${oauthState.platform} conectado vía Zernio para tenant ${String(oauthState.tenantId).substring(0, 8)}... (accountId ${accountId})`);

        res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
            zernio: 'success',
            platform: oauthState.platform
        }));
    } catch (err) {
        console.error('[ZERNIO-OAUTH] Error inesperado en el callback:', err.message);
        res.redirect(appendOAuthResult(frontendBase, oauthState.returnTo, {
            zernio: 'error',
            reason: 'unexpected_error'
        }));
    }
});

module.exports = router;

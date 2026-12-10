const axios = require('axios');
const { supabase } = require('./supabaseClient');
const { encrypt, decrypt } = require('../utils/encryptionHelper');

// Meta permite refrescar el token cuando está a 7-60 días de vencer
async function refreshMetaToken(metaAccountId) {
    const { data: account } = await supabase
        .from('meta_accounts')
        .select('id, tenant_id, access_token_encrypted, token_expires_at')
        .eq('id', metaAccountId)
        .single();

    if (!account) throw new Error('Cuenta de Meta no encontrada');

    const currentToken = decrypt(account.access_token_encrypted);

    // Llamar a la API de Meta para extender el token
    const response = await axios.get(
        'https://graph.facebook.com/v21.0/oauth/access_token',
        {
            params: {
                grant_type:        'fb_exchange_token',
                client_id:          process.env.META_APP_ID,
                client_secret:      process.env.META_APP_SECRET,
                fb_exchange_token:  currentToken,
            },
            timeout: 10000
        }
    );

    const newToken     = response.data.access_token;
    const expiresInSec = response.data.expires_in || (60 * 24 * 60 * 60);
    const newExpiresAt = new Date(Date.now() + expiresInSec * 1000);

    const { error } = await supabase.from('meta_accounts').update({
        access_token_encrypted: encrypt(newToken),
        token_expires_at:       newExpiresAt.toISOString(),
        last_refreshed_at:      new Date().toISOString(),
        status:                 'active',
    }).eq('id', metaAccountId);
    // 10 dic 2026 (A18): antes esto no chequeaba `error` -- si el update
    // fallaba, el log de abajo igual decía "renovado" y refreshExpiringTokens
    // nunca entraba a su catch, así que la cuenta nunca se marcaba
    // 'needs_reauth' ni se avisaba al tenant. El token viejo seguía
    // venciendo en silencio hasta que WhatsApp/Instagram dejaba de andar.
    if (error) throw new Error(`No se pudo guardar el token renovado: ${error.message}`);

    console.log(`✅ [Meta] Token renovado para cuenta ${metaAccountId}, vence ${newExpiresAt.toISOString()}`);
    return { success: true, expires_at: newExpiresAt };
}

// Job que corre diariamente — busca tokens que vencen pronto y los renueva
async function refreshExpiringTokens() {
    const sevenDaysFromNow = new Date();
    sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

    const { data: expiringSoon } = await supabase
        .from('meta_accounts')
        .select('id, tenant_id, token_expires_at')
        .eq('status', 'active')
        .lte('token_expires_at', sevenDaysFromNow.toISOString());

    console.log(`🔄 [Meta] ${expiringSoon?.length || 0} tokens próximos a vencer`);

    for (const account of (expiringSoon || [])) {
        try {
            await refreshMetaToken(account.id);
        } catch (err) {
            console.error(`❌ [Meta] No se pudo renovar token de cuenta ${account.id}:`, err.message);
            
            // Si falla la renovación, marcar como 'needs_reauth' y notificar
            await supabase.from('meta_accounts')
                .update({ status: 'needs_reauth' })
                .eq('id', account.id);

            await supabase.from('users').select('email, id').eq('id', account.tenant_id).single()
                .then(({ data: user }) => {
                    if (user) {
                        supabase.from('lead_alerts').insert({
                            tenant_id: account.tenant_id,
                            type: 'meta_token_expiring',
                            message: 'Tu conexión con Meta (WhatsApp/Instagram) necesita ser renovada. Entrá a Conectar Canales → Meta → Reconectar.',
                        }).catch(() => {});
                    }
                });
        }
    }
}

module.exports = { refreshMetaToken, refreshExpiringTokens };

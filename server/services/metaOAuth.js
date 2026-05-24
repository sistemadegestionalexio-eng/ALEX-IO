/**
 * META OAUTH ENDPOINT
 * Agregar en server/index.js o server/routes/saas.js
 *
 * Requiere en .env:
 *   FB_APP_ID=tu_app_id
 *   FB_APP_SECRET=tu_app_secret
 *
 * Flujo:
 *   1. Frontend hace FB.login() → obtiene user_access_token
 *   2. Frontend llama POST /api/saas/meta-connect con ese token
 *   3. Backend intercambia por long-lived token (60 días)
 *   4. Backend lista páginas del usuario
 *   5. Guarda en whatsapp_sessions con provider='messenger' o 'instagram'
 *   6. Retorna las páginas conectadas al frontend
 */

const axios = require('axios');
const { supabaseAdmin: supabase } = require('./supabaseClient');

// ── Handler principal ─────────────────────────────────────────
async function metaConnectHandler(req, res) {
    const { userAccessToken, companyName, customPrompt, instanceId } = req.body;
    const tenantId = req.tenant?.id;
    const ownerEmail = req.tenant?.email || '';

    if (!userAccessToken) {
        return res.status(400).json({ error: 'userAccessToken es requerido' });
    }
    if (!tenantId) {
        return res.status(401).json({ error: 'Tenant no autenticado' });
    }

    const FB_APP_ID     = process.env.FB_APP_ID;
    const FB_APP_SECRET = process.env.FB_APP_SECRET;

    if (!FB_APP_ID || !FB_APP_SECRET) {
        return res.status(500).json({ error: 'FB_APP_ID y FB_APP_SECRET no configurados en .env' });
    }

    try {
        // ── PASO 1: Intercambiar short-lived por long-lived token ──
        const llTokenRes = await axios.get('https://graph.facebook.com/oauth/access_token', {
            params: {
                grant_type:        'fb_exchange_token',
                client_id:         FB_APP_ID,
                client_secret:     FB_APP_SECRET,
                fb_exchange_token: userAccessToken
            },
            timeout: 10000
        });
        const longLivedUserToken = llTokenRes.data.access_token;
        console.log(`[META-CONNECT] Long-lived user token obtenido para tenant ${tenantId}`);

        // ── PASO 2: Listar páginas del usuario ─────────────────────
        const pagesRes = await axios.get('https://graph.facebook.com/v19.0/me/accounts', {
            params: {
                access_token: longLivedUserToken,
                fields: 'id,name,access_token,instagram_business_account{id,username}'
            },
            timeout: 10000
        });

        const pages = pagesRes.data.data || [];
        if (pages.length === 0) {
            return res.status(400).json({ 
                error: 'No se encontraron páginas de Facebook asociadas a esta cuenta.',
                hint: 'Asegurate de tener al menos una Página de Facebook y haberla seleccionado en el popup de login.'
            });
        }

        console.log(`[META-CONNECT] ${pages.length} página(s) encontradas para tenant ${tenantId}`);

        // ── PASO 3: Guardar cada página en whatsapp_sessions ───────
        const connected = [];

        for (const page of pages) {
            const pageId          = page.id;
            const pageName        = page.name;
            const pageAccessToken = page.access_token; // Ya es long-lived para páginas
            const igAccount       = page.instagram_business_account;

            // Determinar instanceId — usar el enviado o generar uno nuevo
            const sessionInstanceId = instanceId || `meta_${pageId}_${Date.now()}`;

            // Upsert en whatsapp_sessions
            const { error: upsertErr } = await supabase
                .from('whatsapp_sessions')
                .upsert({
                    instance_id:          sessionInstanceId,
                    session_id:           sessionInstanceId,
                    key_type:             'metadata',
                    key_id:               'status',
                    value:                '{}',
                    tenant_id:            tenantId,
                    owner_email:          ownerEmail,
                    company_name:         companyName || pageName,
                    provider:             'messenger',
                    status:               'online',
                    external_mapping_key: pageId,        // ← clave para resolveInstanceId
                    meta_access_token:    pageAccessToken,
                    meta_business_account_id: pageId,
                    custom_prompt:        customPrompt || null,
                    updated_at:           new Date().toISOString()
                }, { onConflict: 'instance_id' });

            if (upsertErr) {
                console.error(`[META-CONNECT] Error guardando página ${pageId}:`, upsertErr.message);
                continue;
            }

            const pageResult = {
                instance_id: sessionInstanceId,
                page_id:     pageId,
                page_name:   pageName,
                provider:    'messenger',
                status:      'online'
            };

            // Si tiene Instagram Business vinculado, crear sesión adicional
            if (igAccount?.id) {
                const igInstanceId = `instagram_${igAccount.id}_${Date.now()}`;

                await supabase.from('whatsapp_sessions').upsert({
                    instance_id:          igInstanceId,
                    session_id:           igInstanceId,
                    key_type:             'metadata',
                    key_id:               'status',
                    value:                '{}',
                    tenant_id:            tenantId,
                    owner_email:          ownerEmail,
                    company_name:         `${companyName || pageName} (Instagram)`,
                    provider:             'instagram',
                    status:               'online',
                    external_mapping_key: igAccount.id, // ← PSID de Instagram
                    meta_access_token:    pageAccessToken,
                    custom_prompt:        customPrompt || null,
                    updated_at:           new Date().toISOString()
                }, { onConflict: 'instance_id' });

                pageResult.instagram = {
                    instance_id: igInstanceId,
                    ig_id:       igAccount.id,
                    username:    igAccount.username || null
                };
            }

            connected.push(pageResult);
        }

        console.log(`[META-CONNECT] ✅ ${connected.length} canal(es) conectados para tenant ${tenantId}`);

        res.json({
            success:   true,
            connected,
            total:     connected.length,
            message:   `${connected.length} canal(es) de Meta conectados correctamente.`
        });

    } catch (err) {
        const status = err.response?.status;
        const fbMsg  = err.response?.data?.error?.message;
        console.error('[META-CONNECT] Error:', fbMsg || err.message);

        if (status === 401 || fbMsg?.includes('token')) {
            return res.status(401).json({ 
                error: 'Token de Facebook inválido o expirado. Intentá conectar nuevamente.',
                detail: fbMsg
            });
        }
        res.status(500).json({ error: 'Error conectando con Meta', detail: fbMsg || err.message });
    }
}

// ── Desconectar una página ────────────────────────────────────
async function metaDisconnectHandler(req, res) {
    const { instanceId } = req.params;
    const tenantId = req.tenant?.id;

    try {
        const { error } = await supabase
            .from('whatsapp_sessions')
            .update({ status: 'disconnected', updated_at: new Date().toISOString() })
            .eq('instance_id', instanceId)
            .eq('tenant_id', tenantId);

        if (error) throw error;
        res.json({ success: true, instanceId });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

// ── Listar páginas conectadas del tenant ──────────────────────
async function metaPagesHandler(req, res) {
    const tenantId = req.tenant?.id;

    try {
        const { data, error } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id, company_name, provider, status, external_mapping_key, updated_at')
            .eq('tenant_id', tenantId)
            .in('provider', ['messenger', 'instagram', 'facebook'])
            .order('updated_at', { ascending: false });

        if (error) throw error;
        res.json({ success: true, pages: data || [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

module.exports = { metaConnectHandler, metaDisconnectHandler, metaPagesHandler };

/**
 * Native Meta OAuth / Pages connection handlers.
 *
 * Flow:
 *   1. Frontend calls FB.login() and receives a short-lived user token.
 *   2. Backend exchanges it for a long-lived user token.
 *   3. Backend lists managed Pages and linked Instagram business accounts.
 *   4. Backend subscribes the app to Page webhooks.
 *   5. Backend stores encrypted Page tokens in whatsapp_sessions per tenant.
 */

const axios = require('axios');
const { supabaseAdmin: supabase } = require('./supabaseClient');
const { encrypt } = require('../utils/encryptionHelper');

const META_API_VERSION = process.env.META_API_VERSION || 'v19.0';
const META_SCOPES = [
    'pages_messaging',
    'pages_read_engagement',
    'pages_show_list',
    'instagram_basic',
    'instagram_manage_messages'
].join(',');
const META_SUBSCRIBED_FIELDS = process.env.META_SUBSCRIBED_FIELDS || 'messages';

// 25 jul 2026 (bug real, causa definitiva del "Error validating client
// secret"): estas dos funciones NO limpiaban el valor. Al copiar/pegar el
// App ID o el Secret en Render es facilísimo dejar un espacio o salto de
// línea invisible al final -- el valor se ve idéntico al de Meta pero se
// mandaba a Facebook con ese caracter pegado, y el token exchange fallaba
// con "Error validating client secret" aunque a ojo estuviera bien. Se
// limpia comillas + espacios, igual que ya hace el diagnóstico de IA en
// adminRoutes.js.
function getMetaAppId() {
    return (process.env.META_APP_ID || process.env.FB_APP_ID || '').replace(/['"]/g, '').trim();
}

function getMetaAppSecret() {
    return (process.env.META_APP_SECRET || process.env.FB_APP_SECRET || '').replace(/['"]/g, '').trim();
}

function safeInstanceId(value) {
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '_');
}

// 29 jul 2026: el upsert de whatsapp_sessions solo declara onConflict en
// instance_id -- si la MISMA página/cuenta de Meta ya está vinculada a OTRO
// tenant (protección real de aislamiento, no un bug), Postgres rechaza el
// insert por la restricción única idx_whatsapp_sessions_meta_provider_key,
// y sin este helper el usuario solo veía el error crudo de SQL en vez de
// una causa entendible.
function friendlyMetaSaveError(rawMessage) {
    if (typeof rawMessage === 'string' && rawMessage.includes('idx_whatsapp_sessions_meta_provider_key')) {
        return 'Esta página/cuenta de Meta ya está conectada a otra cuenta de ALEX IO. Desconectala de ahí primero, o usá una página distinta.';
    }
    return rawMessage;
}

function buildMetaCredentials({ pageAccessToken, pageId, pageName, igAccount = null }) {
    return {
        pageAccessToken,
        metaAccessToken: pageAccessToken,
        accessToken: pageAccessToken,
        pageId,
        pageName,
        instagramBusinessAccountId: igAccount?.id || null,
        instagramUsername: igAccount?.username || null
    };
}

function buildEncryptedCredentialPayload(credentials) {
    const credentialsJson = JSON.stringify(credentials);
    return {
        credentials_encrypted: encrypt(credentialsJson),
        meta_access_token: encrypt(credentials.metaAccessToken)
    };
}

async function subscribePageToWebhooks(pageId, pageAccessToken) {
    const response = await axios.post(
        `https://graph.facebook.com/${META_API_VERSION}/${pageId}/subscribed_apps`,
        null,
        {
            params: {
                access_token: pageAccessToken,
                subscribed_fields: META_SUBSCRIBED_FIELDS
            },
            timeout: 10000
        }
    );

    return response.data;
}

// 29 jul 2026: SuperAdmin necesita un bot de Meta propio ("el bot de demo
// de ALEX IO"), pero la cuenta real de Facebook del dueño solo administra
// UNA página, y esa misma página ya está conectada a un tenant real
// (decisión explícita: no crear una segunda página en Meta para esto).
// En vez de que SuperAdmin intente crear su PROPIA fila para esa misma
// página (lo que siempre choca contra la restricción única de
// aislamiento por tenant), SuperAdmin opera directo sobre el tenant que
// ya la tiene conectada -- mismo patrón que "ver/gestionar la cuenta
// real" en vez de duplicarla. Cualquier tenant normal (no superadmin)
// sigue usando su propio tenantId sin ningún cambio.
function getMetaEffectiveTenantId(req) {
    if (req.tenant?.role === 'SUPERADMIN') {
        return (process.env.META_DEMO_TENANT_ID || '').trim() || req.tenant.id;
    }
    return req.tenant?.id;
}

async function metaConfigHandler(req, res) {
    const appId = getMetaAppId();
    if (!appId) {
        return res.status(500).json({
            error: 'META_APP_ID no configurado en el servidor',
            code: 'META_APP_ID_MISSING'
        });
    }

    res.json({
        appId,
        version: META_API_VERSION,
        scopes: META_SCOPES,
        // 21 julio 2026: "Facebook Login for Business" -- si la app tiene
        // una Configuración creada en Meta (bundle de permisos + tipo de
        // token), FB.login() debe usar `config_id` en vez de `scope` suelto.
        // Opcional y backward-compatible: sin este env var, el frontend
        // sigue usando `scope` como antes.
        // mismo criterio de limpieza que el App ID/Secret -- un espacio
        // invisible en el config_id rompería el FB.login().
        configId: (process.env.META_LOGIN_CONFIG_ID || '').replace(/['"]/g, '').trim() || null
    });
}

// ── Handler principal ─────────────────────────────────────────
async function metaConnectHandler(req, res) {
    const { userAccessToken, companyName, customPrompt, instanceId } = req.body;
    const tenantId = getMetaEffectiveTenantId(req);
    const rawCallerTenantId = req.tenant?.id;
    const ownerEmail = req.tenant?.email || '';
    // Una fila existente "es mía" si pertenece al tenant efectivo (ej. el
    // tenant real del demo) O al tenant crudo del que llama (ej.
    // tenant_superadmin en llamadas previas antes de este fix, o pruebas
    // de reset) -- solo se bloquea si pertenece a un tercero real.
    const isMineTenant = (ownerTenantId) => ownerTenantId === tenantId || ownerTenantId === rawCallerTenantId;

    if (!userAccessToken) {
        return res.status(400).json({ error: 'userAccessToken es requerido' });
    }
    if (!tenantId) {
        return res.status(401).json({ error: 'Tenant no autenticado' });
    }

    const META_APP_ID = getMetaAppId();
    const META_APP_SECRET = getMetaAppSecret();

    if (!META_APP_ID || !META_APP_SECRET) {
        return res.status(500).json({ error: 'META_APP_ID y META_APP_SECRET no configurados en .env' });
    }

    try {
        // ── PASO 1: Intercambiar short-lived por long-lived token ──
        const llTokenRes = await axios.get('https://graph.facebook.com/oauth/access_token', {
            params: {
                grant_type:        'fb_exchange_token',
                client_id:         META_APP_ID,
                client_secret:     META_APP_SECRET,
                fb_exchange_token: userAccessToken
            },
            timeout: 10000
        });
        const longLivedUserToken = llTokenRes.data.access_token;
        console.log(`[META-CONNECT] Long-lived user token obtenido para tenant ${tenantId}`);

        // ── PASO 2: Listar páginas del usuario ─────────────────────
        const pagesRes = await axios.get(`https://graph.facebook.com/${META_API_VERSION}/me/accounts`, {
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

        // ── PASO 3: Suscribir y guardar cada página en whatsapp_sessions ───────
        const connected = [];
        const failed = [];

        for (const page of pages) {
            const pageId = page.id;
            const pageName = page.name;
            const pageAccessToken = page.access_token;
            const igAccount = page.instagram_business_account;

            if (!pageAccessToken) {
                failed.push({ page_id: pageId, page_name: pageName, error: 'Meta no devolvió page access token para esta página.' });
                continue;
            }

            try {
                await subscribePageToWebhooks(pageId, pageAccessToken);
            } catch (subscribeErr) {
                const detail = subscribeErr.response?.data?.error?.message || subscribeErr.message;
                console.error(`[META-CONNECT] Error suscribiendo página ${pageId}:`, detail);
                failed.push({ page_id: pageId, page_name: pageName, error: detail });
                continue;
            }

            const pageCredentials = buildMetaCredentials({ pageAccessToken, pageId, pageName, igAccount });
            const encryptedPageCredentials = buildEncryptedCredentialPayload(pageCredentials);

            // 29 jul 2026: la restricción única real (idx_whatsapp_sessions_
            // meta_provider_key) es GLOBAL sobre (provider, external_mapping_
            // key) -- confirmado empíricamente, no está scopeada por tenant.
            // Si esta misma página YA está conectada bajo el mismo tenant
            // efectivo (ver getMetaEffectiveTenantId, ej. el bot de demo de
            // SuperAdmin reconectándose), hay que reusar su instance_id real
            // para que el upsert la actualice -- generar un instance_id
            // nuevo (`meta_${tenantId}_${pageId}` o el instanceId del wizard)
            // rompería contra esa restricción con un INSERT en vez de UPDATE.
            const { data: existingRow } = await supabase
                .from('whatsapp_sessions')
                .select('instance_id, tenant_id')
                .eq('provider', 'messenger')
                .eq('external_mapping_key', pageId)
                .maybeSingle();

            if (existingRow && !isMineTenant(existingRow.tenant_id)) {
                failed.push({ page_id: pageId, page_name: pageName, error: friendlyMetaSaveError('duplicate key value violates unique constraint "idx_whatsapp_sessions_meta_provider_key"') });
                continue;
            }

            const sessionInstanceId = existingRow
                ? existingRow.instance_id
                : (pages.length === 1 && instanceId
                    ? safeInstanceId(instanceId)
                    : safeInstanceId(`meta_${tenantId}_${pageId}`));

            const { error: upsertErr } = await supabase
                .from('whatsapp_sessions')
                .upsert({
                    instance_id:          sessionInstanceId,
                    session_id:           sessionInstanceId,
                    key_type:             'metadata',
                    key_id:               'status',
                    value:                JSON.stringify({ pageId, pageName, subscribedFields: META_SUBSCRIBED_FIELDS }),
                    tenant_id:            tenantId,
                    owner_email:          ownerEmail,
                    company_name:         companyName || pageName,
                    provider:             'messenger',
                    status:               'online',
                    external_mapping_key: pageId,
                    meta_business_account_id: pageId,
                    custom_prompt:        customPrompt || null,
                    updated_at:           new Date().toISOString(),
                    ...encryptedPageCredentials
                }, { onConflict: 'instance_id' });

            if (upsertErr) {
                console.error(`[META-CONNECT] Error guardando página ${pageId}:`, upsertErr.message);
                failed.push({ page_id: pageId, page_name: pageName, error: friendlyMetaSaveError(upsertErr.message) });
                continue;
            }

            const pageResult = {
                instance_id: sessionInstanceId,
                page_id:     pageId,
                page_name:   pageName,
                provider:    'messenger',
                status:      'online',
                subscribed:  true
            };

            // Si tiene Instagram Business vinculado, crear sesión adicional con el mismo Page token
            if (igAccount?.id) {
                // Mismo criterio que la página de Messenger de arriba -- la
                // restricción única es global, no por tenant. Reusar el
                // instance_id real si esta cuenta de Instagram ya existe.
                const { data: existingIgRow } = await supabase
                    .from('whatsapp_sessions')
                    .select('instance_id, tenant_id')
                    .eq('provider', 'instagram')
                    .eq('external_mapping_key', igAccount.id)
                    .maybeSingle();

                if (existingIgRow && !isMineTenant(existingIgRow.tenant_id)) {
                    failed.push({ ig_id: igAccount.id, username: igAccount.username || null, error: friendlyMetaSaveError('duplicate key value violates unique constraint "idx_whatsapp_sessions_meta_provider_key"') });
                } else {
                    const igInstanceId = existingIgRow ? existingIgRow.instance_id : safeInstanceId(`instagram_${tenantId}_${igAccount.id}`);
                    const igCredentials = buildMetaCredentials({ pageAccessToken, pageId, pageName, igAccount });
                    const encryptedIgCredentials = buildEncryptedCredentialPayload(igCredentials);

                    const { error: igErr } = await supabase.from('whatsapp_sessions').upsert({
                        instance_id:          igInstanceId,
                        session_id:           igInstanceId,
                        key_type:             'metadata',
                        key_id:               'status',
                        value:                JSON.stringify({ pageId, pageName, instagramBusinessAccountId: igAccount.id, subscribedFields: META_SUBSCRIBED_FIELDS }),
                        tenant_id:            tenantId,
                        owner_email:          ownerEmail,
                        company_name:         `${companyName || pageName} (Instagram)`,
                        provider:             'instagram',
                        status:               'online',
                        external_mapping_key: igAccount.id,
                        meta_business_account_id: pageId,
                        custom_prompt:        customPrompt || null,
                        updated_at:           new Date().toISOString(),
                        ...encryptedIgCredentials
                    }, { onConflict: 'instance_id' });

                    if (igErr) {
                        console.error(`[META-CONNECT] Error guardando Instagram ${igAccount.id}:`, igErr.message);
                        failed.push({ ig_id: igAccount.id, username: igAccount.username || null, error: friendlyMetaSaveError(igErr.message) });
                    } else {
                        pageResult.instagram = {
                            instance_id: igInstanceId,
                            ig_id:       igAccount.id,
                            username:    igAccount.username || null,
                            provider:    'instagram',
                            status:      'online'
                        };
                    }
                }
            }

            connected.push(pageResult);
        }

        if (connected.length === 0) {
            return res.status(400).json({
                error: 'No se pudo conectar ninguna página de Meta.',
                detail: failed[0]?.error || null,
                failed
            });
        }

        console.log(`[META-CONNECT] ✅ ${connected.length} canal(es) conectados para tenant ${tenantId}`);

        res.json({
            success:   true,
            connected,
            failed,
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
    const tenantId = getMetaEffectiveTenantId(req);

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

// ── Desconectar TODAS las páginas/cuentas de Meta del tenant ──
// 29 jul 2026: pedido explícito -- un solo botón para desconectar todo
// Messenger + Instagram de una vez, en vez de tener que tocar
// "Desconectar" página por página. Mismo soft-disconnect (status, no
// borrado) que ya usa metaDisconnectHandler para una sola página --
// reversible, no destruye credenciales ni el mapping_key.
async function metaDisconnectAllHandler(req, res) {
    const tenantId = getMetaEffectiveTenantId(req);
    if (!tenantId) return res.status(401).json({ error: 'Tenant no autenticado' });

    try {
        const { data, error } = await supabase
            .from('whatsapp_sessions')
            .update({ status: 'disconnected', updated_at: new Date().toISOString() })
            .eq('tenant_id', tenantId)
            .in('provider', ['messenger', 'instagram', 'facebook'])
            .select('instance_id');

        if (error) throw error;
        res.json({ success: true, disconnected: (data || []).length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

// ── Listar páginas conectadas del tenant ──────────────────────
async function metaPagesHandler(req, res) {
    const tenantId = getMetaEffectiveTenantId(req);

    try {
        // 29 jul 2026: regresión real -- este filtro de status ya se había
        // agregado antes en la sesión (fix documentado: "UI mostraba un
        // canal desconectado como activo"), pero se perdió cuando el
        // archivo se reescribió por completo el 19 de julio. Sin esto,
        // "Desconectar todo"/"Desconectar" cambian el status en la base
        // (confirmado) pero el panel sigue contando esas filas como
        // conectadas, porque nunca las filtra por status.
        const { data, error } = await supabase
            .from('whatsapp_sessions')
            .select('instance_id, company_name, provider, status, external_mapping_key, updated_at')
            .eq('tenant_id', tenantId)
            .in('provider', ['messenger', 'instagram', 'facebook'])
            .in('status', ['online', 'active'])
            .order('updated_at', { ascending: false });

        if (error) throw error;
        res.json({ success: true, pages: data || [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

module.exports = { metaConfigHandler, metaConnectHandler, metaDisconnectHandler, metaDisconnectAllHandler, metaPagesHandler };

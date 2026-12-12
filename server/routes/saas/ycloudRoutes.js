// Conector WhatsApp vía YCloud (BSP) -- flujo de "WhatsApp Business App
// Coexistence" (Embedded Signup de Meta con YCloud como Technical
// Development Partner). El cliente escanea un QR con su propia app de
// WhatsApp Business real -- gratis, sin verificación de negocio de Meta.
// Reserva de plan: STARTER en adelante (planChannelGate.js), no FREE.
//
// 24 agosto 2026. API real de YCloud confirmada contra docs.ycloud.com /
// helpdocs.ycloud.com (no inventada):
//   - Bind:  POST https://api.ycloud.com/v2/whatsapp/businessAccounts/{wabaId}/smb/bind
//            header X-API-Key
//   - Envío: POST https://api.ycloud.com/v2/whatsapp/messages
//            body {from, to, type:'text', text:{body}}
// 2 detalles NO confirmados por documentación pública (honesto, no
// asumido como cierto): el body exacto del bind, y si YCloud devuelve el
// número real de WhatsApp (para usarlo como `from` al enviar) o solo el
// phoneNumberId. Se loguea la respuesta CRUDA del bind completa para
// poder confirmar/ajustar con la primera prueba real.
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');

const { supabase, isSupabaseEnabled } = require('../../services/supabaseClient');
const { encrypt, decrypt } = require('../../utils/encryptionHelper');
const { isChannelAllowedForPlan } = require('../../utils/planChannelGate');
const { getBotLimit, countTenantBots } = require('../../utils/planBotLimit');

const isDev = process.env.NODE_ENV !== 'production';
const safeError = (err, fallback = 'Error interno del servidor') => (isDev ? (err?.message || fallback) : fallback);

const YCLOUD_API_BASE = 'https://api.ycloud.com/v2';

function getYcloudApiKey() {
    return (process.env.YCLOUD_API_KEY || '').replace(/['"]/g, '').trim();
}

// Config para el frontend -- nunca hardcodeada del lado del cliente, mismo
// criterio que metaConfigHandler() (metaOAuth.js).
router.get('/ycloud-config', (req, res) => {
    const appId = (process.env.META_APP_ID || process.env.FB_APP_ID || '').replace(/['"]/g, '').trim();
    const configId = (process.env.META_LOGIN_CONFIG_ID_YCLOUD || '').replace(/['"]/g, '').trim();
    const solutionID = (process.env.YCLOUD_SOLUTION_ID || '').replace(/['"]/g, '').trim();

    if (!appId || !configId || !solutionID) {
        return res.status(500).json({
            error: 'YCloud no está configurado en el servidor (falta META_APP_ID, META_LOGIN_CONFIG_ID_YCLOUD o YCLOUD_SOLUTION_ID).',
            code: 'YCLOUD_CONFIG_MISSING'
        });
    }

    // YCloud BYO (12 dic 2026): mismo chequeo que hace cumplir POST
    // /ycloud/bind -- el frontend lo usa solo para decidir si MOSTRAR la
    // opción "lo maneja la plataforma", el que de verdad lo hace cumplir
    // es el bind (ver más abajo). "Plan a medida" no tiene flag propio
    // todavía, ver el comentario en el bind.
    const allowPlatformMode = req.tenant?.plan === 'ENTERPRISE' || !!req.tenant?.isWhiteLabelUser;

    res.json({
        appId,
        configId,
        solutionID,
        version: process.env.META_API_VERSION || 'v19.0',
        allowPlatformMode
    });
});

router.post('/ycloud/bind', async (req, res) => {
    if (!isSupabaseEnabled) return res.status(500).json({ error: 'Supabase no está disponible' });

    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Tenant no autenticado' });

    if (!isChannelAllowedForPlan('ycloud', req.tenant?.plan)) {
        return res.status(403).json({
            error: 'Este canal requiere plan Starter o superior. Actualizá tu plan en alexio.online para activarlo.',
            code: 'INSUFFICIENT_PLAN'
        });
    }

    const { wabaId, phoneNumberId, businessId, companyName } = req.body || {};
    if (!wabaId || !phoneNumberId) {
        return res.status(400).json({ error: 'wabaId y phoneNumberId son requeridos' });
    }

    // YCloud BYO (12 dic 2026): `ycloudMode` === 'propia' significa que el
    // comercio trae su propia cuenta/clave de YCloud -- el bind en sí (la
    // llamada de abajo a smb/bind) tiene que hacerse CON ESA clave, no con
    // la global de la plataforma. Fail-closed por diseño: sin apiKey propia
    // no hay bind en modo propia, nunca se cae a la clave global en
    // silencio (ver ycloudAdapter.js para el mismo criterio del lado del
    // envío).
    const ycloudMode = req.body?.ycloudMode === 'propia' ? 'propia' : 'plataforma';

    // El modo `plataforma` (clave global, el dueño paga el consumo) queda
    // reservado para Enterprise y marca blanca -- Starter/Pro NO pueden
    // elegirlo ni por error, tienen que traer su propia cuenta. "Plan a
    // medida" (negociado manualmente, sin un flag propio en el sistema de
    // planes hoy) no está cubierto por este chequeo -- si hace falta,
    // soporte cambia `ycloud_mode` a mano en Supabase para ese tenant
    // puntual, mismo criterio que otras excepciones manuales del proyecto
    // (ver docs/NEON.md y A17 en la memoria del dueño: no hay control de
    // esquema/migraciones automático).
    if (ycloudMode === 'plataforma' && req.tenant?.plan !== 'ENTERPRISE' && !req.tenant?.isWhiteLabelUser) {
        return res.status(403).json({
            error: 'Tu plan no incluye la cuenta de WhatsApp gestionada por la plataforma -- conectá tu propia cuenta de YCloud.',
            code: 'YCLOUD_PLATFORM_MODE_NOT_ALLOWED'
        });
    }

    let apiKey;
    let ownCredentials = {};

    if (ycloudMode === 'propia') {
        const ownApiKey = (req.body?.apiKey || '').trim();
        if (!ownApiKey) {
            return res.status(400).json({ error: 'Falta tu API Key de YCloud para conectar en modo propia.', code: 'YCLOUD_OWN_API_KEY_MISSING' });
        }
        apiKey = ownApiKey;

        // Secreto de verificación del webhook propio (ver
        // routes/ycloudWebhook.js) y token opaco para la URL -- se generan
        // acá, una sola vez; si el comercio reconecta, se mantienen (no se
        // regeneran) para no invalidar lo que ya haya pegado en su panel
        // de YCloud.
        const { data: existing } = await supabase
            .from('whatsapp_sessions')
            .select('credentials_encrypted, ycloud_webhook_token')
            .eq('instance_id', req.body?.instanceId || '__none__')
            .maybeSingle();

        let existingCreds = {};
        if (existing?.credentials_encrypted) {
            try { existingCreds = JSON.parse(decrypt(existing.credentials_encrypted)); } catch (_) {}
        }

        ownCredentials = {
            apiKey,
            webhookSecret: existingCreds.webhookSecret || crypto.randomBytes(32).toString('hex')
        };
        ownCredentials._webhookToken = existing?.ycloud_webhook_token || crypto.randomBytes(24).toString('base64url');
    } else {
        apiKey = getYcloudApiKey();
        if (!apiKey) {
            return res.status(500).json({ error: 'YCLOUD_API_KEY no configurada en el servidor', code: 'YCLOUD_API_KEY_MISSING' });
        }
    }

    let instanceId = req.body?.instanceId;
    let isReconnectingOwnBot = false;

    if (instanceId) {
        try {
            const { data: existingSession } = await supabase
                .from('whatsapp_sessions')
                .select('instance_id, tenant_id')
                .eq('instance_id', instanceId)
                .maybeSingle();

            if (existingSession?.tenant_id && existingSession.tenant_id !== tenantId) {
                return res.status(403).json({ error: 'No tenés permisos para reutilizar esta instancia.' });
            }
            isReconnectingOwnBot = !!existingSession;
        } catch (e) {
            console.warn('⚠️ [YCLOUD-BIND] No se pudo validar la instancia solicitada:', e.message);
        }
    } else {
        instanceId = `v5_${crypto.randomUUID()}`;
    }

    // Mismo criterio que POST /connect (Baileys): reconectar un bot propio
    // ya existente no cuenta como "crear otro bot" contra el límite del plan.
    if (!isReconnectingOwnBot) {
        try {
            const botLimit = getBotLimit(req.tenant?.plan);
            const currentBotCount = await countTenantBots(supabase, tenantId);
            if (currentBotCount >= botLimit) {
                return res.status(403).json({
                    error: `Tu plan permite hasta ${botLimit} bot${botLimit === 1 ? '' : 's'}. Actualizá tu plan en alexio.online para crear más.`,
                    code: 'BOT_LIMIT_REACHED'
                });
            }
        } catch (e) {
            console.error('❌ [YCLOUD-BIND] No se pudo verificar el límite de bots, se rechaza por seguridad:', e.message);
            return res.status(503).json({
                error: 'No se pudo verificar el límite de bots. Intentá de nuevo en unos segundos.',
                code: 'BOT_LIMIT_CHECK_FAILED'
            });
        }
    }

    // 29 agosto 2026 -- CONFIRMADO contra la documentación real de YCloud
    // (Partner Center, guía de Technology Development Partner /
    // Embedded Signup): el endpoint smb/bind NO espera body, solo el
    // wabaId en la URL -- "the binding appears to occur via the URL
    // parameter alone". Antes se mandaba {phoneNumberId, businessId} en
    // el body: si YCloud valida el schema del body de forma estricta
    // (additionalProperties:false), cualquier campo inesperado hace que
    // la llamada falle SIEMPRE con 400 -- esto explica por qué el bind
    // podía no funcionar nunca en producción. Se manda body vacío.
    // La respuesta real confirmada trae `id` (= el phoneNumberId real) y
    // `phoneNumber` (el número E.164 real) -- ya no son campos "no
    // confirmados", quedan usados como fuente de verdad.
    let bindResponse = null;
    try {
        const bindRes = await axios.post(
            `${YCLOUD_API_BASE}/whatsapp/businessAccounts/${encodeURIComponent(wabaId)}/smb/bind`,
            {},
            { headers: { 'X-API-Key': apiKey, 'Content-Type': 'application/json' }, timeout: 15000 }
        );
        bindResponse = bindRes.data;
        console.log(`[YCLOUD-BIND] Respuesta cruda de YCloud para waba ${wabaId}:`, JSON.stringify(bindResponse));
    } catch (err) {
        const detail = err.response?.data?.message || err.response?.data?.error || err.message;
        console.error('[YCLOUD-BIND] Error en el bind con YCloud:', detail);
        return res.status(502).json({ error: 'Error conectando con YCloud', detail: safeError(err, detail) });
    }

    // El `id` de la respuesta del bind ES el phoneNumberId real (confirmado
    // en la doc oficial) -- se prioriza sobre el que mandó el frontend desde
    // el postMessage de Meta, que puede venir vacío/desactualizado.
    const resolvedPhoneNumberId = bindResponse?.id || phoneNumberId;
    const phoneNumber = bindResponse?.phoneNumber || bindResponse?.displayPhoneNumber || bindResponse?.phone_number || null;

    const { _webhookToken, ...ownCredsToStore } = ownCredentials;
    const credentials = {
        wabaId, phoneNumberId: resolvedPhoneNumberId, businessId: businessId || null, phoneNumber, bindResponse,
        ...(ycloudMode === 'propia' ? ownCredsToStore : {})
    };

    try {
        const { error: upsertErr } = await supabase
            .from('whatsapp_sessions')
            .upsert({
                instance_id: instanceId,
                session_id: instanceId,
                key_type: 'metadata',
                key_id: 'status',
                value: JSON.stringify({ wabaId, phoneNumberId: resolvedPhoneNumberId }),
                credentials_encrypted: encrypt(JSON.stringify(credentials)),
                tenant_id: tenantId,
                owner_email: req.tenant?.email || '',
                company_name: companyName || 'Alex Bot',
                provider: 'ycloud',
                status: 'online',
                external_mapping_key: wabaId,
                ycloud_mode: ycloudMode,
                ycloud_webhook_token: ycloudMode === 'propia' ? _webhookToken : null,
                updated_at: new Date().toISOString()
            }, { onConflict: 'instance_id' });

        if (upsertErr) throw upsertErr;
    } catch (err) {
        console.error('[YCLOUD-BIND] Error guardando la sesión:', err.message);
        return res.status(500).json({ error: 'Error guardando la conexión', detail: safeError(err) });
    }

    console.log(`[YCLOUD-BIND] ✅ WhatsApp conectado vía YCloud para tenant ${tenantId.substring(0, 8)}... (waba ${wabaId}, modo ${ycloudMode})`);

    const response = { success: true, instanceId, wabaId, phoneNumberId: resolvedPhoneNumberId, status: 'online', ycloudMode };

    if (ycloudMode === 'propia') {
        // NO CONFIRMADO contra la documentación pública de YCloud (honesto,
        // no asumido como cierto, mismo criterio que el resto de este
        // archivo): esto asume que la cuenta propia del comercio permite
        // configurar un webhook con URL y secreto de firma propios desde
        // SU panel de YCloud. Falta confirmar esto contra una cuenta real
        // antes de depender de esto en producción.
        const base = (process.env.BACKEND_URL || process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || 'https://whatsapp-fullstack-ylsx.onrender.com').replace(/\/+$/, '');
        response.webhookUrl = `${base}/api/webhooks/ycloud/${_webhookToken}`;
        response.webhookSecret = ownCredsToStore.webhookSecret;
        response.webhookInstructions = 'Pegá esta URL y este secreto en la configuración de webhooks de TU cuenta de YCloud (Settings → Webhooks).';
    }

    res.json(response);
});

// ── GET /ycloud-wallet -- el propio comercio consulta su saldo prepago ──
// (modo plataforma con la wallet habilitada por un SUPERADMIN, ver
// routes/superadmin/billingRoutes.js). Para modo propia o plataforma sin
// wallet, devuelve enabled:false -- no hay nada que mostrar.
router.get('/ycloud-wallet', async (req, res) => {
    if (!isSupabaseEnabled) return res.status(500).json({ error: 'Supabase no está disponible' });
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(401).json({ error: 'Tenant no autenticado' });

    try {
        const { data: user, error } = await supabase
            .from('users')
            .select('ycloud_wallet_enabled, ycloud_wallet_balance_cents')
            .eq('id', tenantId)
            .maybeSingle();
        if (error) throw error;

        if (!user?.ycloud_wallet_enabled) {
            return res.json({ success: true, enabled: false });
        }

        res.json({ success: true, enabled: true, balanceCents: user.ycloud_wallet_balance_cents });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

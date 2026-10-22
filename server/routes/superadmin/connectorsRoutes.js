/**
 * server/routes/superadmin/connectorsRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento. Overview de conectores
 * por tenant, reasignación/toggle de canal, y config global de
 * conectores (Telegram/LINE/Discord/Kakao/QQ/Telnyx/TikTok).
 */
const express = require('express');
const router = express.Router();
const { db, isProd, safeError, logAdminAction } = require('./_shared');

// ============================================
// CONNECTOR OVERVIEW
// ============================================
router.get('/connector-overview', async (req, res) => {
    try {
        // 1. Obtener todos los tenants
        const { data: tenants } = await db
            .from('users')
            .select('id, email, company_name, plan')
            .order('created_at', { ascending: false });

        // 2. Obtener bots activos -- whatsapp_sessions es la fuente real de
        // provider/status/updated_at (bots.provider y bots.updated_at no
        // existen en producción, ver CLAUDE.md secciones 37/58/75).
        const botsResult = await db
            .from('whatsapp_sessions')
            .select('tenant_id, provider, status, updated_at');
        if (botsResult.error) throw botsResult.error;
        const bots = botsResult.data;

        // 3. Obtener estados de connector_status si existe (sin .catch()
        // encadenado -- el query builder de supabase-js no es una Promise
        // real hasta que se resuelve, no tiene ese método; ver CLAUDE.md
        // secciones 37/58/75 para el mismo bug ya visto varias veces).
        const connectorsResult = await db
            .from('connector_status')
            .select('*');
        const connectors = connectorsResult.error ? [] : connectorsResult.data;

        // 3.5 Obtener permisos de tenant_channel_permissions
        const permissionsResult = await db
            .from('tenant_channel_permissions')
            .select('*');
        const permissions = permissionsResult.error ? [] : permissionsResult.data;

        // 4. Construir mapa por tenant
        const CHANNELS = [
            'whatsapp', 'meta', 'telegram', 'line',
            'kakao', 'qq', 'telnyx', 'webbot',
            '360dialog', 'manychat'
        ];
        // whatsapp_sessions.provider guarda 'baileys' para WhatsApp -- mismo
        // mapeo ya establecido en saas.js (/my-connectors), sección 37.
        const PROVIDER_TO_CHANNEL = { baileys: 'whatsapp' };
        // 'online' es el valor real que usa whatsapp_sessions.status para un
        // canal genuinamente conectado (Baileys, Zernio, TikTok, etc. -- ver
        // 18+ archivos del proyecto). El literal 'connected' solo lo puede
        // traer connector_status (tabla legacy); antes connected_count/
        // channel_totals solo comparaban contra 'connected' y por eso nunca
        // contaban un bot real conectado.
        const CONNECTED_STATUSES = ['online', 'connected'];

        const overview = (tenants || []).map(tenant => {
            const tenantBots = (bots || [])
                .filter(b => b.tenant_id === tenant.id);
            const tenantConnectors = (connectors || [])
                .filter(c => c.tenant_id === tenant.id);
            const tenantPermissions = (permissions || [])
                .filter(p => p.tenant_id === tenant.id);

            const channels = CHANNELS.reduce((acc, channel) => {
                const bot = tenantBots.find(b => (PROVIDER_TO_CHANNEL[b.provider] || b.provider) === channel);
                const conn = tenantConnectors.find(c => c.channel === channel);

                let status = 'not_configured';
                if (bot) status = bot.status || 'connected';
                if (conn) status = conn.status;

                const alwaysEnabled = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'].includes(channel);
                const perm = tenantPermissions.find(p => p.channel === channel);
                const is_enabled = alwaysEnabled ? true : (perm ? perm.is_enabled : false);

                acc[channel] = {
                    status,
                    last_activity: conn?.last_activity || bot?.updated_at || null,
                    messages_today: conn?.messages_today || 0,
                    error: conn?.error_message || null,
                    is_enabled
                };
                return acc;
            }, {});

            const connected_count = Object.values(channels)
                .filter(c => CONNECTED_STATUSES.includes(c.status)).length;

            return {
                tenant_id:       tenant.id,
                email:           tenant.email,
                company_name:    tenant.company_name,
                plan:            tenant.plan,
                channels,
                connected_count,
                total_channels:  CHANNELS.length
            };
        });

        res.json({
            overview,
            summary: {
                total_tenants: overview.length,
                channel_totals: CHANNELS.reduce((acc, ch) => {
                    acc[ch] = overview.filter(t =>
                        CONNECTED_STATUSES.includes(t.channels[ch]?.status)
                    ).length;
                    return acc;
                }, {})
            }
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// REASSIGN CHANNEL -- consolidación multi-canal al tenant "Dueño" (ver
// plan de rediseño enterprise del CRM, Fase 2). Reasigna una fila YA
// conectada de whatsapp_sessions (Instagram/Messenger/Telegram/etc.) de
// un tenant a otro sin rehacer el OAuth -- las credenciales encriptadas y
// el external_mapping_key quedan intactos, solo cambia tenant_id.
// ============================================
router.post('/reassign-channel', async (req, res) => {
    try {
        const { instanceId, toTenantId } = req.body;
        if (!instanceId || !toTenantId) {
            return res.status(400).json({ error: 'instanceId y toTenantId son requeridos' });
        }

        const { data: session, error: fetchErr } = await db
            .from('whatsapp_sessions')
            .select('instance_id, tenant_id, provider, company_name')
            .eq('instance_id', instanceId)
            .maybeSingle();
        if (fetchErr) throw fetchErr;
        if (!session) return res.status(404).json({ error: 'Instancia no encontrada' });

        const { data: toTenant, error: tenantErr } = await db
            .from('users').select('id, email').eq('id', toTenantId).maybeSingle();
        if (tenantErr) throw tenantErr;
        if (!toTenant) return res.status(404).json({ error: 'Tenant de destino no encontrado' });

        const fromTenantId = session.tenant_id;
        const { error: updateErr } = await db
            .from('whatsapp_sessions')
            .update({ tenant_id: toTenantId })
            .eq('instance_id', instanceId);
        if (updateErr) throw updateErr;

        console.log(`[SUPERADMIN] Canal ${instanceId} (${session.provider}) reasignado de tenant ${fromTenantId} a ${toTenantId} por ${req.tenant.email}`);
        await logAdminAction(req, 'reassign_channel', toTenantId, { instanceId, provider: session.provider, fromTenantId, toTenantId });
        res.json({ success: true, instanceId, provider: session.provider, fromTenantId, toTenantId });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// TOGGLE CHANNEL PERMISSION
// ============================================
router.post('/toggle-channel', async (req, res) => {
    try {
        const { tenant_id, channel, is_enabled } = req.body;

        // Verificar si ya existe el permiso
        const { data: existing } = await db
            .from('tenant_channel_permissions')
            .select('id')
            .eq('tenant_id', tenant_id)
            .eq('channel', channel)
            .single();

        let result;
        if (existing) {
            const { data, error } = await db
                .from('tenant_channel_permissions')
                .update({ is_enabled, updated_at: new Date() })
                .eq('id', existing.id)
                .select();
            if (error) throw error;
            result = data;
        } else {
            const { data, error } = await db
                .from('tenant_channel_permissions')
                .insert([{ tenant_id, channel, is_enabled }])
                .select();
            if (error) throw error;
            result = data;
        }

        await logAdminAction(req, 'toggle_channel', tenant_id, { channel, is_enabled });
        res.json({ success: true, permission: result[0] });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// GLOBAL CONNECTORS CONFIG (SuperAdmin)
// ============================================

// GET /api/superadmin/global-connectors
router.get('/global-connectors', async (req, res) => {
    res.json({
        connectors: {
            telegram: {
                configured: !!process.env.TELEGRAM_BOT_TOKEN,
                vars: {
                    TELEGRAM_BOT_TOKEN: !!process.env.TELEGRAM_BOT_TOKEN,
                    TELEGRAM_WEBHOOK_SECRET: !!process.env.TELEGRAM_WEBHOOK_SECRET,
                }
            },
            line: {
                configured: !!(process.env.LINE_CHANNEL_ACCESS_TOKEN &&
                               process.env.LINE_CHANNEL_SECRET),
                vars: {
                    LINE_CHANNEL_ACCESS_TOKEN: !!process.env.LINE_CHANNEL_ACCESS_TOKEN,
                    LINE_CHANNEL_SECRET: !!process.env.LINE_CHANNEL_SECRET,
                    LINE_CHANNEL_ID: !!process.env.LINE_CHANNEL_ID,
                }
            },
            discord: {
                configured: !!(process.env.DISCORD_BOT_TOKEN &&
                               process.env.DISCORD_PUBLIC_KEY),
                vars: {
                    DISCORD_BOT_TOKEN: !!process.env.DISCORD_BOT_TOKEN,
                    DISCORD_PUBLIC_KEY: !!process.env.DISCORD_PUBLIC_KEY,
                    DISCORD_APPLICATION_ID: !!process.env.DISCORD_APPLICATION_ID,
                }
            },
            kakao: {
                configured: !!process.env.KAKAO_REST_API_KEY,
                vars: {
                    KAKAO_REST_API_KEY: !!process.env.KAKAO_REST_API_KEY,
                    KAKAO_WEBHOOK_SECRET: !!process.env.KAKAO_WEBHOOK_SECRET,
                    KAKAO_ADMIN_KEY: !!process.env.KAKAO_ADMIN_KEY,
                }
            },
            qq: {
                configured: !!process.env.QQ_BOT_TOKEN,
                vars: {
                    QQ_BOT_ID: !!process.env.QQ_BOT_ID,
                    QQ_BOT_TOKEN: !!process.env.QQ_BOT_TOKEN,
                    QQ_BOT_SECRET: !!process.env.QQ_BOT_SECRET,
                }
            },
            telnyx: {
                configured: !!process.env.TELNYX_API_KEY,
                vars: {
                    TELNYX_API_KEY: !!process.env.TELNYX_API_KEY,
                    TELNYX_PUBLIC_KEY: !!process.env.TELNYX_PUBLIC_KEY,
                    TELNYX_PHONE_NUMBER: !!process.env.TELNYX_PHONE_NUMBER,
                }
            },
            tiktok: {
                configured: false,
                comingSoon: true,
                vars: {
                    TIKTOK_CLIENT_KEY: !!process.env.TIKTOK_CLIENT_KEY,
                    TIKTOK_CLIENT_SECRET: !!process.env.TIKTOK_CLIENT_SECRET,
                }
            },
        }
    });
});

// POST /api/superadmin/global-connectors/telegram/register-webhook
router.post('/global-connectors/telegram/register-webhook', async (req, res) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
    const baseUrl = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';

    if (!token) {
        return res.status(400).json({
            error: 'TELEGRAM_BOT_TOKEN no está configurado en Render'
        });
    }

    try {
        const axios = require('axios');
        const response = await axios.post(
            `https://api.telegram.org/bot${token}/setWebhook`,
            {
                url: `${baseUrl}/api/telegram/webhook`,
                secret_token: secret,
                allowed_updates: ['message', 'edited_message', 'callback_query'],
            }
        );

        if (response.data.ok) {
            await logAdminAction(req, 'register_telegram_webhook', null, { baseUrl });
            res.json({
                success: true,
                message: 'Webhook de Telegram registrado correctamente',
                result: response.data,
            });
        } else {
            res.status(400).json({ error: response.data.description });
        }
    } catch (e) {
        res.status(500).json({ error: isProd ? 'Error interno del servidor' : (e.response?.data?.description || e.message) });
    }
});

// GET /api/superadmin/global-connectors/telegram/verify
router.get('/global-connectors/telegram/verify', async (req, res) => {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) return res.status(400).json({ error: 'Token no configurado en Render' });

    try {
        const axios = require('axios');
        const r = await axios.get(
            `https://api.telegram.org/bot${token}/getWebhookInfo`
        );
        res.json({ webhook: r.data.result });
    } catch (e) {
        res.status(500).json({ error: isProd ? 'Error interno del servidor' : (e.response?.data?.description || e.message) });
    }
});

module.exports = router;

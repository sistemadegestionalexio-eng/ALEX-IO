const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const { isChannelAllowedForPlan } = require('../../utils/planChannelGate');
const { createChannelStartToken } = require('../../utils/channelLinkToken');

const isDev = process.env.NODE_ENV !== 'production';
function safeError(error) {
  return isDev ? (error && error.message) : 'Error interno del servidor';
}

// ============================================
// MY CONNECTORS (TENANT OVERVIEW)
// ============================================
router.get('/my-connectors', async (req, res) => {
    const tenantId = req.tenant.id;
    try {
        // 14 julio 2026 (bug real de producción): esta ruta SIEMPRE tiraba
        // 500 -- `.catch()` encadenado directo sobre el query builder de
        // supabase-js no existe como método (no es una Promise real hasta
        // que se resuelve), así que cada `await ... .catch(...)` de acá
        // abajo lanzaba `TypeError: ...catch is not a function` de entrada.
        // Además, `bots` no tiene columnas `provider` ni `updated_at` --
        // la fuente real de proveedor/estado por instancia es
        // `whatsapp_sessions` (igual que en el resto del código).
        const botsResult = await supabase
            .from('whatsapp_sessions')
            .select('instance_id, provider, status, company_name, updated_at')
            .eq('tenant_id', tenantId);
        const bots = botsResult.error ? [] : botsResult.data;

        const connectorsResult = await supabase
            .from('connector_status')
            .select('*')
            .eq('tenant_id', tenantId);
        const connectors = connectorsResult.error ? [] : connectorsResult.data;

        const permissionsResult = await supabase
            .from('tenant_channel_permissions')
            .select('*')
            .eq('tenant_id', tenantId);
        const permissions = permissionsResult.error ? [] : permissionsResult.data;

        // 23 julio 2026: Discord y TikTok dejan de ser 'coming_soon' -- ambos
        // conectores quedaron funcionales y verificados de punta a punta
        // (Discord commit f11ec30, TikTok commit c9993fe). QQ pasa a
        // coming_soon (sí sigue sin probarse). Los estados ahora respetan
        // la escalera de planes de la sección 58/60 en vez de un "Bloqueado"
        // fijo por canal.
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
            { id: 'qq',         name: 'QQ',           icon: '🐧', docs: false, coming_soon: true },
            { id: 'discord',    name: 'Discord',      icon: '🎮', docs: true  },
            { id: 'tiktok',     name: 'TikTok',       icon: '🎵', docs: true  },
        ];

        const alwaysEnabled = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'];
        // Canales con camino de conexión autoservicio por tenant (no requieren
        // que el SuperAdmin les habilite un permiso previo).
        const selfServe = ['discord', 'tiktok'];

        // 'baileys' (WhatsApp Web/QR) es el provider real que se guarda en
        // whatsapp_sessions para el canal 'whatsapp' -- sin este mapeo, un
        // bot de WhatsApp conectado de verdad seguía figurando como
        // "no configurado" en esta lista.
        const PROVIDER_TO_CHANNEL = { baileys: 'whatsapp' };
        const result = CHANNELS.map(ch => {
            const bot = (bots || []).find(b => (PROVIDER_TO_CHANNEL[b.provider] || b.provider) === ch.id);
            const conn = (connectors || []).find(c => c.channel === ch.id);
            const perm = (permissions || []).find(p => p.channel === ch.id);

            let status = 'not_configured';
            if (ch.coming_soon) status = 'coming_soon';
            else if (bot) status = 'connected'; // ya conectado: nunca se bloquea retroactivamente
            else if (!isChannelAllowedForPlan(ch.id, req.tenant.plan)) status = 'disabled'; // candado por plan
            else if (!alwaysEnabled.includes(ch.id) && !selfServe.includes(ch.id) && !(perm && perm.is_enabled)) status = 'disabled'; // Grupo B sin activar
            else if (conn) status = conn.status;

            const is_enabled = status !== 'disabled' && status !== 'coming_soon';

            return {
                ...ch,
                status,
                is_enabled,
                bot_name:      bot?.company_name || null,
                last_activity: conn?.last_activity || bot?.updated_at || null,
                messages_today: conn?.messages_today || 0,
                error:         conn?.error_message || null,
            };
        });

        res.json({ connectors: result });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ============================================
// AVAILABLE CHANNELS & ACTIVATION (SaaS v5)
// ============================================
router.get('/available-channels', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const tenantPlan = req.tenant.plan;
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

        // Ver cuáles tiene activados este tenant en la tabla bots o permisos.
        // 18 julio 2026: mismo bug ya documentado y corregido en
        // /my-connectors -- `.catch()` encadenado directo sobre el query
        // builder de supabase-js no es una Promise real hasta que se
        // resuelve, así que tiraba 500 siempre. Encontrado de rebote
        // probando el gate de plan agregado en esta misma sesión.
        const permsResult = await supabase
            .from('tenant_channel_permissions')
            .select('*')
            .eq('tenant_id', tenantId);
        const perms = permsResult.error ? [] : permsResult.data;

        const permMap = {};
        (perms || []).forEach(p => { permMap[p.channel] = p.is_enabled || p.enabled; });

        // También ver si ya creó un bot en 'bots'
        const botsResult = await supabase
            .from('bots')
            .select('provider, status')
            .eq('tenant_id', tenantId);
        const bots = botsResult.error ? [] : botsResult.data;
        const botMap = {};
        (bots || []).forEach(b => { botMap[b.provider] = b.status === 'active' || b.status === 'online' || b.status === 'connected'; });

        // TikTok se conecta con credenciales propias del tenant (App ID/Secret
        // vía /channel-credentials), no con token global de SuperAdmin -- su
        // "activado" se lee de whatsapp_sessions, no de bots/permisos.
        const tiktokResult = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('tenant_id', tenantId)
            .eq('provider', 'tiktok')
            .eq('status', 'online')
            .limit(1)
            .maybeSingle();
        const tiktokActivated = !tiktokResult.error && !!tiktokResult.data;

        // Zernio (BSP unificado WhatsApp/Instagram/Facebook) -- mismo
        // criterio que TikTok: credenciales propias del tenant, se lee de
        // whatsapp_sessions en vez de bots/permisos. Cubre las 3
        // plataformas bajo un solo 'zernio' -- activo si el tenant conectó
        // al menos una.
        const zernioResult = await supabase
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('tenant_id', tenantId)
            .in('provider', ['zernio_whatsapp', 'zernio_instagram', 'zernio_facebook'])
            .eq('status', 'online')
            .limit(1)
            .maybeSingle();
        const zernioActivated = !zernioResult.error && !!zernioResult.data;

        const PLAN_LOCK_MESSAGE = '🔒 Disponible en planes pagos';

        const channels = [
            // Canales siempre activos -- salvo que el tenant sea FREE, en
            // cuyo caso solo WhatsApp (Baileys) queda realmente activo.
            // Un canal ya activado antes de esta restricción (grandfathered)
            // no se bloquea retroactivamente.
            ...ALWAYS_ON.map(ch => {
                const isActivated = ch === 'whatsapp' ? true : (botMap[ch] || permMap[ch] || false);
                if (!isChannelAllowedForPlan(ch, tenantPlan) && !isActivated) {
                    return {
                        id: ch, always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: ch, always_on: true,
                    available: true, activated: true,
                    ui_status: 'active',
                };
            }),
            // Canales avanzados
            ...Object.entries(GATED).map(([ch, globalConfigured]) => {
                const isActivated = botMap[ch] || permMap[ch] || false;
                if (!isChannelAllowedForPlan(ch, tenantPlan) && !isActivated) {
                    return {
                        id: ch, always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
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
            // 23 julio 2026: TikTok dejó de ser 'coming_soon' -- conector
            // directo real (Business API, credenciales por tenant), nivel
            // Enterprise en la escalera de planes.
            (() => {
                if (!isChannelAllowedForPlan('tiktok', tenantPlan) && !tiktokActivated) {
                    return {
                        id: 'tiktok', always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: 'tiktok', always_on: false,
                    available: true, activated: tiktokActivated,
                    ui_status: tiktokActivated ? 'active' : 'available',
                };
            })(),
            (() => {
                if (!isChannelAllowedForPlan('zernio', tenantPlan) && !zernioActivated) {
                    return {
                        id: 'zernio', always_on: false,
                        available: false, activated: false,
                        ui_status: 'locked_plan',
                        lock_message: PLAN_LOCK_MESSAGE,
                    };
                }
                return {
                    id: 'zernio', always_on: false,
                    available: true, activated: zernioActivated,
                    ui_status: zernioActivated ? 'active' : 'available',
                };
            })()
        ];

        res.json({ channels });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

router.post('/channels/:channel/activate', async (req, res) => {
    try {
        const tenantId = req.tenant.id;
        const { channel } = req.params;
        // 21 agosto 2026: 'telnyx' se sacó de este flujo genérico -- solo
        // marcaba un flag decorativo (sin comprar ningún número real, sin
        // pegarle a la API de Telnyx en absoluto). La activación real con
        // compra de número vive en telnyxSmsRoutes.js
        // (POST /api/saas/telnyx-sms/activate), addon pago con
        // requireTenantOwner, mismo patrón que el Agente de Voz.
        const GATED = ['telegram','line','discord','kakao'];

        if (channel === 'telnyx') {
            return res.status(410).json({
                error: 'Activá Telnyx desde el panel de Telnyx SMS/WhatsApp (POST /api/saas/telnyx-sms/activate) -- esta ruta ya no lo maneja.'
            });
        }

        if (!GATED.includes(channel)) {
            return res.status(400).json({ error: 'Canal no válido' });
        }

        if (!isChannelAllowedForPlan(channel, req.tenant.plan)) {
            return res.status(403).json({
                error: 'Este canal requiere un plan pago. Actualizá tu plan en alexio.online para activarlo.',
                code: 'INSUFFICIENT_PLAN'
            });
        }

        // Verificar que el SuperAdmin lo habilitó en variables globales
        const globalConfigured = {
            telegram: !!process.env.TELEGRAM_BOT_TOKEN,
            line:     !!(process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.LINE_CHANNEL_SECRET),
            discord:  !!(process.env.DISCORD_BOT_TOKEN && process.env.DISCORD_PUBLIC_KEY),
            kakao:    !!process.env.KAKAO_REST_API_KEY,
        }[channel];

        if (!globalConfigured) {
            return res.status(403).json({
                error: 'Este canal aún no ha sido configurado globalmente por el administrador.'
            });
        }

        // 23 julio 2026 (bug real): esta ruta respondía 500 SIEMPRE, para
        // TODOS los canales del Grupo B -- el upsert original iba a la tabla
        // `bots` con una columna `provider` que NO existe en la base real
        // (confirmado: `column bots.provider does not exist`), y aunque
        // hubiera pasado, el `.catch()` encadenado sobre el builder de
        // tenant_channel_permissions tiraba TypeError igual. Ningún tenant
        // pudo activar Telegram/LINE/Discord/Kakao/Telnyx jamás por acá.
        // Se registra la activación donde el resto del código la busca de
        // verdad: whatsapp_sessions (deterministicamente por tenant+canal,
        // mismo patrón que /channel-credentials) + tenant_channel_permissions.
        const instanceId = `${channel}_${tenantId.substring(0, 8)}`;
        const { error } = await supabase.from('whatsapp_sessions').upsert({
            instance_id:  instanceId,
            session_id:   instanceId,
            key_type:     'metadata',
            key_id:       'status',
            value:        '{}',
            tenant_id:    tenantId,
            provider:     channel,
            status:       'online',
            company_name: `${channel.charAt(0).toUpperCase() + channel.slice(1)} Bot`,
            updated_at:   new Date().toISOString()
        }, { onConflict: 'instance_id' });

        if (error) {
            console.error('[ACTIVATE-CHANNEL] Error activating channel:', error);
            return res.status(500).json({ error: 'Error al activar canal en la base de datos' });
        }

        // Habilitar el permiso del canal (sin .catch() sobre el builder --
        // no existe ese método, tiraba TypeError; se chequea error normal).
        const { error: permErr } = await supabase.from('tenant_channel_permissions').upsert({
            tenant_id: tenantId,
            channel: channel,
            is_enabled: true
        }, { onConflict: 'tenant_id,channel' });
        if (permErr) console.warn('[ACTIVATE-CHANNEL] permissions upsert (no crítico):', permErr.message);

        const bot = { id: instanceId, instance_id: instanceId, provider: channel, status: 'active' };

        let activationPayload = {};

        if (channel === 'telegram') {
            const botUsername = (process.env.TELEGRAM_BOT_USERNAME || '').replace(/['"]/g, '').replace(/^@/, '').trim();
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

        // Ítem 6 de docs/PENDIENTES-ALEXIO.md, parte 2: esta activación
        // nunca escribe webhook_url ni owner_email en whatsapp_sessions --
        // si un lead de este canal llega a score >= 60, hotLeadAlertService
        // no tiene a quién avisarle (ver hayDestinatario ahí). Se avisa
        // ACA, al guardar la configuración del canal, en vez de que el
        // dueño se entere recién cuando ya perdió una venta.
        const destinatarioWarning = 'Activaste este canal sin un email ni webhook configurado para alertas: '
            + 'si un cliente se convierte en Lead Caliente por este canal, no se va a avisar a nadie.';

        res.json({
            success: true,
            bot,
            ...activationPayload,
            warning: destinatarioWarning,
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

module.exports = router;

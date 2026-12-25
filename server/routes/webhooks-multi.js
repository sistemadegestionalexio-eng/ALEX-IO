/**
 * webhooks-multi.js
 * Enrutador de webhooks para múltiples plataformas integradas en V5.
 */
const express = require('express');
const router = express.Router();

// Importamos dinámicamente los servicios como JS modules no es totalmente nativo en CJS,
// así que usaremos async/await import() si el proyecto es CommonJS, o un bypass temporal.
// El index.js usa `require`. Vamos a usar un bypass o import() dinámico.

const { logInfo, logError } = require('../utils/logger');
const { resolveInstanceId } = require('../services/webhookBroker');
const { verifyInstanceOwnership } = require('../services/whatsapp/instanceOwnership');

const ManyChatAPI = require('../services/manychatAPI.js');
const { loadInstanceConfig } = require('../services/instanceLoader');
const { verifyKey } = require('discord-interactions');
const messageRouterModule = require('../services/messageRouter.js');
const messageRouter = messageRouterModule.default || messageRouterModule;
const manychatService = new ManyChatAPI(messageRouter);
const { verifySenderId, issueSenderId } = require('../utils/webchatSenderToken');

const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || process.env.FB_VERIFY_TOKEN || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';

const ensureVerifyTokenConfigured = (res) => {
    if (VERIFY_TOKEN) return true;
    logError('[Webhook] Verify token is not configured. Set META_VERIFY_TOKEN or WHATSAPP_WEBHOOK_VERIFY_TOKEN.');
    res.status(503).send('Webhook verify token not configured');
    return false;
};

// 31 jul 2026 (auditoría STRIDE, Denial of Service): /webchat y
// /webchat/voice son públicos (sin JWT, por diseño -- el widget de
// soporte del dashboard y la demo de la landing) y llaman al cascade
// real de IA -- pero no tenían NINGÚN rate limit ni chequeo de cuota, a
// diferencia de /api/widget/message (index.js) que ya tiene el mismo
// patrón. Mismo criterio acá: límite en memoria por tenantId+IP.
const webchatRateLimits = new Map();
const WEBCHAT_RATE_LIMIT_WINDOW_MS = 60000; // 1 minuto
const WEBCHAT_RATE_LIMIT_MAX = 20; // 20 requests/minuto por clave

setInterval(() => {
    const cutoff = Date.now() - WEBCHAT_RATE_LIMIT_WINDOW_MS;
    for (const [key, bucket] of webchatRateLimits) {
        if (bucket.windowStart < cutoff) webchatRateLimits.delete(key);
    }
}, 30_000).unref();

function checkWebchatRateLimit(req, tenantId) {
    const key = `${tenantId || 'anon'}:${req.ip}`;
    const now = Date.now();
    const bucket = webchatRateLimits.get(key) || { count: 0, windowStart: now };
    if (now - bucket.windowStart > WEBCHAT_RATE_LIMIT_WINDOW_MS) {
        bucket.count = 0;
        bucket.windowStart = now;
    }
    bucket.count++;
    webchatRateLimits.set(key, bucket);
    return bucket.count <= WEBCHAT_RATE_LIMIT_MAX;
}

/**
 * Discord Signature Verification (Ed25519)
 *
 * 31 agosto 2026 -- reescrita tras encontrar 2 bugs reales confirmados con
 * una reproducción empírica (mismo criterio de la sección 108, que ya había
 * arreglado este patrón en otros 4 webhooks pero nunca tocó este archivo):
 *   1. `crypto.verify('ed25519', data, {key, format:'der', type:'public'}, sig)`
 *      TIRA EXCEPCIÓN SIEMPRE -- `type: 'public'` no es un valor válido para
 *      ese objeto de opciones (Node espera 'spki'/'pkcs1', no 'public').
 *      Confirmado generando un par de claves real y una firma genuinamente
 *      válida: la llamada explota antes de comparar nada. Como el catch
 *      externo devuelve `false` ante cualquier excepción, esto significa que
 *      con `publicKey` configurada el endpoint SIEMPRE rechazaba, tráfico
 *      real incluido -- no solo era inseguro, estaba directamente roto.
 *   2. El `if (publicKey)` de más abajo no tenía ningún `else` -- si
 *      `publicKey` no estaba configurada (ni por tenant ni global), la
 *      verificación se saltaba entera y CUALQUIER webhook forjado se
 *      procesaba sin validar nada (mismo patrón fail-open ya corregido en
 *      discordWebhook.js/qqWebhook.js/kakaoWebhook.js/telnyxWebhook.js/
 *      telnyxCallWebhook.js en la sección 89 -- este archivo quedó afuera
 *      de esa ronda por ser un webhook de Discord DISTINTO al que se
 *      auditó ahí).
 * Se reemplaza por `verifyKey` de `discord-interactions` (la misma librería
 * ya probada y en uso real en discordWebhook.js, sección 114) en vez de una
 * tercera implementación manual de Ed25519 -- es async, hay que awaitearla
 * (discordWebhook.js ya tuvo ese mismo bug de olvidar el `await`).
 */
const verifyDiscordSignature = async (req, publicKey) => {
    const signature = req.headers['x-signature-ed25519'];
    const timestamp = req.headers['x-signature-timestamp'];
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));

    if (!signature || !timestamp || !rawBody) return false;

    try {
        return await verifyKey(rawBody, signature, timestamp, publicKey);
    } catch (e) {
        console.warn('[Discord] Verification failed:', e.message);
        return false;
    }
};


/**
 * TikTok webhook handler (Production Ready)
 * - HMAC signature verification (timestamp + nonce + rawBody)
 * - Proper payload normalization via TikTokAdapter
 * - GET handler for TikTok challenge verification
 */
const { verifyTikTokSignature } = require('../services/tiktokAPI');
const TikTokAdapter = require('../services/tiktokAdapter');

// GET: TikTok sends a challenge during webhook registration
const handleTikTokChallenge = (req, res) => {
    const challenge = req.query.challenge;
    if (challenge) {
        logInfo(`[TikTok] Challenge verification: ${challenge}`);
        return res.status(200).send(challenge);
    }
    return res.status(200).json({ status: 'TikTok webhook endpoint active' });
};

const handleTikTokWebhook = async (req, res) => {
    const crypto = require('crypto');
    const requestId = crypto.randomUUID();

    try {
        // 1. Parse body first -- hace falta para saber QUÉ tenant es y con qué
        //    App Secret verificar la firma (cada tenant tiene su propia app de
        //    TikTok, no hay un secreto global compartido como en Meta).
        //    23 julio 2026: antes se verificaba primero con el secreto global
        //    (TIKTOK_APP_SECRET) únicamente -- cualquier webhook firmado con el
        //    secreto propio del tenant fallaba con 401.
        const body = Buffer.isBuffer(req.body)
            ? JSON.parse(req.body.toString('utf8'))
            : req.body;

        if (!body || body.event !== 'message') {
            return res.status(200).send('OK'); // Ack non-message events silently (no se procesa nada)
        }

        logInfo(`[TikTok] Webhook received (${requestId})`);

        // 2. Normalize payload with priority-based field mapping
        const { userId, text, instanceId } = TikTokAdapter.normalizePayload(body, requestId);

        // 3. Resolve instance (use explicit instanceId or resolve from TikTok IDs)
        const resolvedId = instanceId
            ? await resolveInstanceId('tiktok', instanceId)
            : null;

        const finalInstanceId = resolvedId || instanceId || 'multi_tiktok_default';

        // 4. Verify HMAC con el App Secret del tenant resuelto; si no se pudo
        //    resolver (o no tiene secreto propio), cae al global de env.
        let tenantAppSecret = null;
        if (resolvedId) {
            try {
                const cfg = await loadInstanceConfig(resolvedId);
                tenantAppSecret = cfg?.credentials?.tiktokAppSecret || null;
            } catch (e) { /* fallback al secreto global */ }
        }
        verifyTikTokSignature(req, tenantAppSecret);

        // --- Anti-replay (después de validar la firma) ---
        const tsHeader = req.headers['x-tiktok-timestamp'];
        if (tsHeader) {
            const tsSeconds = parseInt(tsHeader, 10);
            const ageSeconds = Math.floor(Date.now() / 1000) - tsSeconds;
            if (ageSeconds > 300) {
                console.warn('[TikTok] Replay attack detectado — timestamp viejo');
                return res.status(400).send('Timestamp expired');
            }
        }

        const nonce = req.headers['x-tiktok-nonce'];
        if (nonce) {
            const { redis } = require('../services/redisService');
            if (redis) {
                const nonceKey = `tiktok:nonce:${nonce}`;
                const exists = await redis.get(nonceKey);
                if (exists) {
                    console.warn('[TikTok] Nonce duplicado — posible replay attack');
                    return res.status(400).send('Duplicate request');
                }
                await redis.setex(nonceKey, 600, '1'); // TTL 10 min
            }
        }
        // --------------------------------------------------------

        // --- DEEPSEEK MATRIX: Country / Capabilities Check ---
        const countryResolver = require('../services/countryResolver');
        const senderCountry = body?.sender?.country_code || body?.user?.country || 'UNKNOWN';
        const capabilities = await countryResolver.getCapabilities(senderCountry);

        if (capabilities.tier === 'blocked') {
            logError(`[TikTok] Blocked by Region (${senderCountry}): ${capabilities.message}`);
            return res.status(200).send('OK'); // Silently drop
        }

        // 5. Route through messageRouter (not alexBrain directly)
        const stdMessage = messageRouterModule.createStandardizedMessage(
            'tiktok',
            userId,
            text || '[non-text-input]',
            { instanceId: finalInstanceId, requestId, senderCountry, capabilities }
        );
        await messageRouterModule.handleIncomingMessage(stdMessage);

        res.status(200).send('OK');
    } catch (error) {
        logError(`[TikTok] Webhook error (${requestId}):`, error.message);
        // Always return 200 to TikTok to prevent retries on our errors
        res.status(error.status || 200).send(error.status === 401 ? 'Unauthorized' : 'OK');
    }
};

/**
 * Webchat handler (Moved from adapter to Route)
 */
const handleWebchatMessage = async (req, res) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    try {
        const { senderId, signature, text, metadata = {}, tenantId: bodyTenantId } = req.body;
        const tenantId = bodyTenantId || metadata?.tenantId || 'demo-tenant';

        if (!checkWebchatRateLimit(req, tenantId)) {
            return res.status(429).json({ success: false, error: 'Demasiadas solicitudes, intentá en un momento.' });
        }

        if (!senderId || !text) {
            console.warn(`⚠️ [Webchat] Payload incompleto:`, req.body);
            return res.status(200).json({
                success: true,
                reply: '¡Hola! Recibí tu conexión, pero no el mensaje. ¿En qué puedo ayudarte?'
            });
        }

        // LC1 (12 dic 2026): senderId firmado por el servidor (ver GET
        // /webchat/session) -- sin esto, cualquiera podía mandar el
        // senderId de otro visitante y secuestrar su hilo de conversación.
        // Se rechaza en vez de degradar silenciosamente: a diferencia de
        // /webchat/voice (bucket genérico compartido, sin datos reales de
        // ningún tenant), acá SÍ hay conversaciones reales de negocios
        // reales atadas a ese senderId.
        if (!verifySenderId(tenantId, senderId, signature)) {
            return res.status(401).json({
                success: false,
                error: 'session_invalid',
                needsNewSession: true
            });
        }

        // Inject IP for tracking
        metadata.ip = ip;
        metadata.tenantId = tenantId;
        
        logInfo(`[Webchat] Mensaje recibido de ${senderId} [IP: ${ip}] [Tenant: ${tenantId}]`);
        
        let claimedInstanceId = metadata?.instanceId || metadata?.instance_id || req.query.instanceId || req.body.instanceId || 'multi_web_default';
        // SECURITY FIX (21 octubre 2026, auditoría externa Codex, hallazgo
        // crítico #3): este endpoint es público (sin auth) y tanto
        // tenantId como instanceId venían 100% del body/query del
        // visitante, sin verificar que la instancia reclamada perteneciera
        // de verdad al tenant declarado -- un atacante podía mandar
        // {tenantId: 'propio', instanceId: '<bot real de otro tenant>'} y
        // el bot ajeno le contestaba usando SU prompt/personalidad real
        // (fuga de lógica de negocio + costo de IA a nombre del tenant
        // declarado, no del dueño real del bot). `multi_web_default` sigue
        // sin requerir ownership -- es el bucket genérico sin instancia
        // real asociada, no hay nada que verificar ahí.
        if (claimedInstanceId !== 'multi_web_default') {
            const owns = await verifyInstanceOwnership(claimedInstanceId, tenantId);
            if (!owns) {
                logError(`[Webchat] instanceId "${claimedInstanceId}" no pertenece al tenant declarado "${tenantId}" -- se ignora y se usa el bucket genérico.`);
                claimedInstanceId = 'multi_web_default';
            }
        }
        const enrichedMetadata = {
            ...(metadata || {}),
            instanceId: claimedInstanceId
        };
        const stdMessage = {
            ...messageRouterModule.createStandardizedMessage('web', senderId, text, enrichedMetadata),
            history: req.body.history || []
        };
        const aiResult = await messageRouterModule.processMessageLocally(stdMessage);
        const replyText = aiResult?.text;

        console.log(`🧠 [Webchat] Respuesta generada:`, replyText);
        
        const responsePayload = { 
            success: true, 
            reply: replyText || 'IA está procesando... reintenta.',
            audioUrl: null 
        };

        // --- TTS CHECK ---
        const { supabase } = require('../services/supabaseClient');
        const { data: bot } = await supabase
            .from('bots')
            .select('voice_enabled, voice')
            .or(`tenant_id.eq.${tenantId},id.eq.${enrichedMetadata.instanceId}`)
            .limit(1)
            .maybeSingle();

        if (bot && bot.voice_enabled && replyText) {
            try {
                // 23 dic 2026: tts-1 -> Deepgram Aura-2 (ver aiModels.js).
                const alexBrain = require('../services/alexBrain');
                const audioBuffer = await alexBrain.generateTTS(replyText, bot.voice || 'onyx');
                responsePayload.audioUrl = `data:audio/mpeg;base64,${audioBuffer.toString('base64')}`;
                logInfo(`[Webchat] TTS generado con voz: ${bot.voice || 'onyx'}`);
            } catch (ttsErr) {
                logError('[Webchat] TTS failed:', ttsErr.message);
            }
        }
        
        res.status(200).json(responsePayload);
    } catch (error) {
        logError(`[Webchat] Error en route [IP: ${ip}]`, error);
        res.status(500).json({ 
            success: false, 
            error: 'Server error', 
            reply: '¡Hola! Disculpame, tuve una pequeña interrupción en mi conexión de red. ¿Me podés repetir la última pregunta y te respondo ya mismo?' 
        });
    }
};

// ============================================
// VERIFICACIÓN DE WEBHOOKS (GET)
// ============================================

router.get('/messenger', (req, res) => {
    let mode = req.query['hub.mode'];
    let token = req.query['hub.verify_token'];
    let challenge = req.query['hub.challenge'];
    if (!ensureVerifyTokenConfigured(res)) return;
    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('WEBHOOK_VERIFIED (Messenger)');
            return res.status(200).send(challenge);
        } else {
            return res.sendStatus(403);
        }
    }
    return res.status(400).send('Faltan parámetros de verificación');
});

router.get('/instagram', (req, res) => {
    let mode = req.query['hub.mode'];
    let token = req.query['hub.verify_token'];
    let challenge = req.query['hub.challenge'];
    if (!ensureVerifyTokenConfigured(res)) return;
    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('WEBHOOK_VERIFIED (Instagram)');
            return res.status(200).send(challenge);
        } else {
            return res.sendStatus(403);
        }
    }
    return res.status(400).send('Faltan parámetros de verificación');
});

router.get('/meta', (req, res) => {
    let mode = req.query['hub.mode'];
    let token = req.query['hub.verify_token'];
    let challenge = req.query['hub.challenge'];
    if (!ensureVerifyTokenConfigured(res)) return;
    if (mode && token) {
        if (mode === 'subscribe' && token === VERIFY_TOKEN) {
            console.log('WEBHOOK_VERIFIED (Meta Cloud API)');
            return res.status(200).send(challenge);
        } else {
            return res.sendStatus(403);
        }
    }
    return res.status(400).send('Faltan parámetros de verificación');
});

// ============================================
// RECEPCIÓN DE MENSAJES (POST)
// ============================================

// SECURITY FIX (ISSUE-006): verifyMetaSignature moved here so it can be applied
// to ALL Meta webhook POST handlers (messenger, instagram, meta).
// Previously only /meta was protected — /messenger and /instagram were open.
const crypto = require('crypto');
const verifyMetaSignature = (req) => {
  const signature = req.headers['x-hub-signature-256'];
  // 25 jul 2026: mismo bug que metaOAuth.js (sección 76) -- sin trim, un
  // espacio/salto de línea invisible copiado a Render hace que el HMAC
  // calculado acá NUNCA matchee la firma real que manda Meta, así que
  // TODO webhook real entrante se rechaza con 403 en silencio (Meta no
  // reintenta agresivamente, así que esto pasa desapercibido). Confirmado
  // simulando un webhook real firmado con el secret "limpio" -- production
  // lo rechazó, lo que probaba que el valor en uso ahí tenía basura.
  const appSecret = (process.env.META_APP_SECRET || process.env.FB_APP_SECRET || '').replace(/['"]/g, '').trim();
  if (!signature || !appSecret) return false;

  const digest = 'sha256=' + crypto
    .createHmac('sha256', appSecret)
    .update(req.rawBody || Buffer.from(JSON.stringify(req.body)))
    .digest('hex');

  const signatureBuffer = Buffer.from(signature);
  const digestBuffer = Buffer.from(digest);
  return signatureBuffer.length === digestBuffer.length && crypto.timingSafeEqual(signatureBuffer, digestBuffer);
};

// 20 agosto 2026 (Tarea #190, compliance de Meta App Review): Meta NO
// documenta ningún campo de suscripción "message_deletions" -- confirmado
// contra developers.facebook.com/docs/messenger-platform/reference/
// webhook-events/ (19 campos reales listados, ninguno de borrado). Lo que
// sí existe y confirma la propia comunidad de developers de Meta (y lo
// respeta el integrador open-source airyhq/airy, que documenta este
// mismo requisito de App Review): la eliminación de un mensaje llega por
// el campo YA suscripto "messages", como un objeto `message` normal pero
// con `is_deleted: "true"` en vez de `text` -- mismo evento, forma
// distinta. No hace falta agregar ningún campo nuevo a la suscripción del
// webhook (ver adminRoutes.js:762-763, ya suscribe "messages").
//
// Para poder borrar la copia guardada hace falta poder encontrarla --
// `messages` no guardaba el mid real de la plataforma hasta esta
// migración (`platform_message_id`, sql/40). Se guarda solo para
// messenger/instagram (el resto de los canales no lo necesita para esto).
async function handleMessageDeletion({ platform, instanceId, mid }) {
    if (!mid) return;
    try {
        const { supabase } = require('../services/supabaseClient');
        const { error } = await supabase
            .from('messages')
            .update({ content: '[Mensaje eliminado por el usuario]' })
            .eq('instance_id', instanceId)
            .eq('platform_message_id', mid);
        if (error) {
            logError(`[Webhook] ${platform}: error borrando copia guardada del mensaje ${mid}`, error);
        } else {
            logInfo(`[Webhook] ${platform}: copia guardada del mensaje ${mid} eliminada (borrado por el usuario)`);
        }
    } catch (e) {
        logError(`[Webhook] ${platform}: excepción borrando copia guardada del mensaje ${mid}`, e);
    }
}

router.post('/messenger', async (req, res) => {
    // SECURITY FIX (ISSUE-006): Verify HMAC signature before processing
    if (!verifyMetaSignature(req)) {
        console.warn('[Webhook] Messenger: invalid signature — request rejected');
        return res.status(403).send('Invalid signature');
    }
    try {
        const body = req.body;
        if (body.object === 'page') {
            for (let entry of body.entry) {
                const pageId = entry.id;
                const resolvedId = await resolveInstanceId('messenger', pageId);
                const fallbackInstanceId = req.query.instanceId || req.body?.instanceId;
                const instanceId = resolvedId || fallbackInstanceId || 'multi_messenger_default';

                for (let messaging of (entry.messaging || [])) {
                    if (messaging.message && messaging.sender) {
                        if (messaging.message.is_deleted) {
                            await handleMessageDeletion({ platform: 'Messenger', instanceId, mid: messaging.message.mid });
                            continue;
                        }
                        const stdMessage = messageRouterModule.createStandardizedMessage(
                            'messenger',
                            messaging.sender.id,
                            messaging.message.text,
                            { instanceId, pageId, messageId: messaging.message.mid }
                        );
                        await messageRouterModule.handleIncomingMessage(stdMessage);
                    }
                }
            }
        }
    } catch (e) {
        logError('[Webhook] Messenger Error', e);
    }
    res.status(200).send('EVENT_RECEIVED');
});

router.post('/instagram', async (req, res) => {
    // SECURITY FIX (ISSUE-006): Verify HMAC signature before processing
    if (!verifyMetaSignature(req)) {
        console.warn('[Webhook] Instagram: invalid signature — request rejected');
        return res.status(403).send('Invalid signature');
    }
    try {
        const body = req.body;
        if (body.object === 'instagram') {
            for (let entry of body.entry) {
                const igId = entry.id;
                const resolvedId = await resolveInstanceId('instagram', igId);
                const fallbackInstanceId = req.query.instanceId || req.body?.instanceId;
                const instanceId = resolvedId || fallbackInstanceId || 'multi_instagram_default';

                for (let messaging of (entry.messaging || [])) {
                    if (messaging.message && messaging.sender) {
                        // Filter out echo messages (bot's own) to prevent loops
                        if (messaging.message.is_echo) continue;

                        if (messaging.message.is_deleted) {
                            await handleMessageDeletion({ platform: 'Instagram', instanceId, mid: messaging.message.mid });
                            continue;
                        }

                        const stdMessage = messageRouterModule.createStandardizedMessage(
                            'instagram',
                            messaging.sender.id,
                            messaging.message.text,
                            { instanceId, pageId: igId, messageId: messaging.message.mid }
                        );
                        await messageRouterModule.handleIncomingMessage(stdMessage);
                    }
                }
            }
        }
    } catch (e) {
        logError('[Webhook] Instagram Error', e);
    }
    res.status(200).send('EVENT_RECEIVED');
});

// verifyMetaSignature is now defined above (ISSUE-006 fix — removed duplicate definition here)
// Keeping /meta handler below which already used it

router.post('/meta', async (req, res) => {
  // ACK inmediato para evitar reintentos de Meta (20s limit)
  res.status(200).send('EVENT_RECEIVED');

  try {
    if (!verifyMetaSignature(req)) {
      console.warn('[META] Invalid signature');
      return;
    }

    const body = req.body;
    
    // 1. WhatsApp Cloud API
    if (body.object === 'whatsapp_business_account') {
      for (let entry of body.entry) {
        for (let change of (entry.changes || [])) {
          if (change.field === 'messages') {
            const val = change.value;
            const msg = val.messages?.[0];
            if (!msg) continue;

            const phoneId = val.metadata?.phone_number_id;
            const resolvedId = await resolveInstanceId('meta', phoneId);

            await messageRouterModule.handleIncomingMessage({
              platform: 'meta',
              senderId: msg.from,
              text: msg.text?.body || '[media]',
              metadata: { 
                instanceId: resolvedId || 'multi_meta_default',
                phoneId,
                messageId: msg.id,
                senderName: val.contacts?.[0]?.profile?.name
              }
            });
          }
        }
      }
    } 
    // 2. Facebook Messenger (Page webhooks)
    else if (body.object === 'page') {
      for (let entry of body.entry || []) {
        const pageId = entry.id;
        const resolvedId = await resolveInstanceId('messenger', pageId);
        const fallbackInstanceId = req.query.instanceId || req.body?.instanceId;

        for (let messaging of (entry.messaging || [])) {
          if (messaging.message && messaging.sender) {
            const isEcho = messaging.message.is_echo;
            if (isEcho) continue; // Ignore bot's own messages

            await messageRouterModule.handleIncomingMessage({
                platform: 'messenger',
                senderId: messaging.sender.id,
                text: messaging.message.text || '[media]',
                metadata: {
                    instanceId: resolvedId || fallbackInstanceId || 'multi_messenger_default',
                    pageId: pageId,
                    messageId: messaging.message.mid
                }
            });
          }
        }
      }
    }
    // 3. Instagram Direct webhooks
    else if (body.object === 'instagram') {
      for (let entry of body.entry || []) {
        const igId = entry.id;
        const resolvedId = await resolveInstanceId('instagram', igId);
        const fallbackInstanceId = req.query.instanceId || req.body?.instanceId;

        for (let messaging of (entry.messaging || [])) {
          if (messaging.message && messaging.sender) {
            const isEcho = messaging.message.is_echo;
            if (isEcho) continue;

            await messageRouterModule.handleIncomingMessage({
                platform: 'instagram',
                senderId: messaging.sender.id,
                text: messaging.message.text || '[media]',
                metadata: {
                    instanceId: resolvedId || fallbackInstanceId || 'multi_instagram_default',
                    pageId: igId,
                    messageId: messaging.message.mid
                }
            });
          }
        }
      }
    }
  } catch (e) {
    console.error('[META] Webhook Error:', e.message);
  }
});

router.get('/tiktok', handleTikTokChallenge);
router.post('/tiktok', handleTikTokWebhook);

// LC1 (12 dic 2026): único lugar que puede EMITIR un senderId válido --
// el widget lo pide una vez por sesión de navegador (sessionStorage) en
// vez de inventar el suyo con Math.random(). Mismo rate limit que el
// resto del endpoint público (es gratis -- no llama IA -- pero sigue
// siendo público, así que igual se limita por abuso/DoS).
router.get('/webchat/session', (req, res) => {
    const tenantId = req.query.tenantId || 'demo-tenant';
    if (!checkWebchatRateLimit(req, tenantId)) {
        return res.status(429).json({ success: false, error: 'Demasiadas solicitudes, intentá en un momento.' });
    }
    const { senderId, signature } = issueSenderId(tenantId);
    res.json({ success: true, senderId, signature });
});

router.post('/webchat', handleWebchatMessage);

/**
 * Webchat Voice handler (Audio input + Transcription + AI Response)
 */
const multer = require('multer');
const voiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.post('/webchat/voice', voiceUpload.single('audio'), async (req, res) => {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    try {
        const { senderId: claimedSenderId, signature, tenantId } = req.body;
        // LC1 (12 dic 2026): este bucket es genérico y compartido (ver el
        // comentario de abajo, "SECURITY FIX 21 octubre 2026" -- nunca usa
        // datos reales de ningún tenant), así que un senderId sin firmar
        // no filtra nada de un negocio real -- se degrada a 'voice_user'
        // en vez de rechazar, mismo criterio ya usado acá para
        // tenantId/instanceId.
        const senderId = verifySenderId(tenantId, claimedSenderId, signature) ? claimedSenderId : null;

        if (!checkWebchatRateLimit(req, tenantId)) {
            return res.status(429).json({ success: false, error: 'Demasiadas solicitudes, intentá en un momento.' });
        }

        let historyRaw = [];
        try { historyRaw = JSON.parse(req.body.history || '[]'); } catch (_) {}

        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No audio file provided' });
        }

        let transcription = '(Mensaje de voz)';

        // 23 dic 2026: whisper-1 -> Deepgram Nova-3 primero (más barato),
        // con fallback a gpt-4o-mini-transcribe (no está en la lista de
        // retiro de OpenAI) si Deepgram falla o no está configurado.
        const OPENAI_KEY = (process.env.OPENAI_API_KEY || '').trim();
        const fs = require('fs');
        const path = require('path');
        const { MODELS, DEEPGRAM_VOICE_ENABLED } = require('../config/aiModels');
        const tmpPath = path.join(__dirname, `../_voice_tmp_${Date.now()}.webm`);
        fs.writeFileSync(tmpPath, req.file.buffer);
        try {
            // 25 dic 2026: voz nueva (Deepgram) en paralelo detrás de
            // DEEPGRAM_VOICE_ENABLED (apagado por defecto) -- el lanzamiento
            // no depende de tener DEEPGRAM_API_KEY en producción. Mientras
            // esté apagado, sigue igual que antes con whisper-1 directo.
            if (!DEEPGRAM_VOICE_ENABLED) {
                if (OPENAI_KEY && OPENAI_KEY.length > 10) {
                    const OpenAI = require('openai');
                    const openai = new OpenAI({ apiKey: OPENAI_KEY });
                    const result = await openai.audio.transcriptions.create({
                        file: fs.createReadStream(tmpPath),
                        model: MODELS.OPENAI_WHISPER,
                        language: 'es'
                    });
                    transcription = result.text || transcription;
                    logInfo(`[Webchat Voice] Whisper transcription: "${transcription}"`);
                }
            } else {
                try {
                    const { transcribeWithDeepgram } = require('../services/adapters/deepgram');
                    const result = await transcribeWithDeepgram(tmpPath, 'es');
                    if (result) {
                        transcription = result;
                        logInfo(`[Webchat Voice] Deepgram transcription: "${transcription}"`);
                    }
                } catch (deepgramErr) {
                    logError('[Webchat Voice] Deepgram failed, probando gpt-4o-mini-transcribe:', deepgramErr.message);
                    if (OPENAI_KEY && OPENAI_KEY.length > 10) {
                        const OpenAI = require('openai');
                        const openai = new OpenAI({ apiKey: OPENAI_KEY });
                        const result = await openai.audio.transcriptions.create({
                            file: fs.createReadStream(tmpPath),
                            model: MODELS.OPENAI_TRANSCRIBE,
                            language: 'es'
                        });
                        transcription = result.text || transcription;
                        logInfo(`[Webchat Voice] gpt-4o-mini-transcribe transcription: "${transcription}"`);
                    }
                }
            }
        } catch (whisperErr) {
            logError('[Webchat Voice] Transcripción falló:', whisperErr.message);
        } finally {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        }

        // Process through AI
        // SECURITY FIX (21 octubre 2026, auditoría externa Codex, mismo
        // patrón que el hallazgo crítico #3 de arriba): `instanceId` acá
        // es SIEMPRE el bucket genérico compartido ('multi_web_voice'),
        // nunca varía -- pero instanceLoader.js usa `tenantIdHint` para
        // resolver personalidad/prompt en instancias con ese prefijo
        // ('multi_'), así que un tenantId del body (100% del visitante,
        // sin auth) podía hacer que este bot de voz genérico respondiera
        // con el prompt real de OTRO tenant. Como este bucket es
        // compartido por diseño (no varía por tenant), se ignora
        // cualquier tenantId reclamado -- siempre el default seguro.
        const enrichedMetadata = {
            tenantId: 'demo-tenant',
            instanceId: 'multi_web_voice',
            ip
        };
        const stdMessage = {
            ...messageRouterModule.createStandardizedMessage('web', senderId || 'voice_user', transcription, enrichedMetadata),
            history: historyRaw
        };
        const aiResult = await messageRouterModule.processMessageLocally(stdMessage);
        const replyText = aiResult?.text;

        const responsePayload = {
            success: true,
            transcription,
            reply: replyText || 'Recibí tu mensaje de voz. ¿En qué puedo ayudarte?',
            audioUrl: null
        };

        // Optional: Generate TTS audio response
        // 23 dic 2026: tts-1 -> Deepgram Aura-2 (ver aiModels.js).
        if (replyText) {
            try {
                const alexBrain = require('../services/alexBrain');
                const audioBuffer = await alexBrain.generateTTS(replyText, 'alloy');
                const base64Audio = audioBuffer.toString('base64');
                responsePayload.audioUrl = `data:audio/mpeg;base64,${base64Audio}`;
            } catch (ttsErr) {
                logError('[Webchat Voice] TTS failed:', ttsErr.message);
            }
        }

        res.status(200).json(responsePayload);
    } catch (error) {
        logError(`[Webchat Voice] Error [IP: ${ip}]`, error);
        res.status(500).json({
            success: false,
            error: 'Voice processing error',
            reply: 'No pude procesar tu mensaje de voz. Por favor, intenta escribir tu mensaje.'
        });
    }
});

/**
 * Discord webhook handler (Inbound - Interactions)
 * Fix: handles both Buffer and pre-parsed JSON body from express.json()
 */
router.post('/discord', async (req, res) => {
    try {
        // Fix: express.json() already parses body. Only parse if still a Buffer.
        const body = Buffer.isBuffer(req.body)
            ? JSON.parse(req.body.toString('utf8'))
            : req.body;
        const { type, data, channel_id, author, content, member } = body;
        
        // 1. Resolve Instance
        let instanceId = req.query.instanceId;
        let tenantId = null;
        
        if (!instanceId && body.guild_id) {
            logInfo(`[Discord Webhook Global] Searching session for guild_id: ${body.guild_id}`);
            const { data: sessCheck, error: sessErr } = await supabase
                .from('whatsapp_sessions')
                .select('instance_id, tenant_id')
                .eq('provider', 'discord')
                .eq('status', 'online')
                .like('value', `%${body.guild_id}%`)
                .maybeSingle();

            if (sessCheck) {
                instanceId = sessCheck.instance_id;
                tenantId = sessCheck.tenant_id;
                logInfo(`[Discord Webhook Global] Found mapped instance: ${instanceId} / tenant: ${tenantId}`);
            }
        }

        if (!instanceId) {
            instanceId = 'multi_discord_default';
        }

        const config = await loadInstanceConfig(instanceId, tenantId);
        
        // 2. Security: Verify Ed25519 Signature -- fail-closed en producción
        // si no hay publicKey configurada (ver comentario de
        // verifyDiscordSignature arriba, sección 89/31 ago 2026).
        const publicKey = config?.credentials?.discordPublicKey || process.env.DISCORD_PUBLIC_KEY;
        if (!publicKey) {
            if (process.env.NODE_ENV === 'production') {
                console.warn('[Discord] Sin DISCORD_PUBLIC_KEY configurada -- rechazando en producción');
                return res.status(401).send('Discord signature verification not configured');
            }
        } else {
            const isValid = await verifyDiscordSignature(req, publicKey);
            if (!isValid && process.env.NODE_ENV === 'production') {
                return res.status(401).send('Invalid request signature');
            }
        }

        // 3. Handle Discord Interaction Types
        // Type 1: PING (Required for URL validation)
        if (type === 1) {
            return res.status(200).json({ type: 1 });
        }

        // Type 2: Slash Command / Interaction
        if (type === 2) {
            const user = body.member?.user || body.user;
            const commandName = data?.name;
            const channelId = body.channel_id;

            logInfo(`[Discord] Interaction received: /${commandName} from ${user?.username}`);

            const stdMessage = messageRouterModule.createStandardizedMessage(
                'discord',
                user.id,
                `/${commandName} ${data?.options?.[0]?.value || ''}`.trim(),
                { instanceId, channelId, authorName: user?.username, interactionId: body.id, interactionToken: body.token }
            );

            // ACK immediately with DEFERRED response (type 5), then follow up
            res.status(200).json({
                type: 5 // DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE — Discord shows "Bot is thinking..."
            });

            // --- TAREA 3: Discord Timeout Protection ---
            const DISCORD_TOKEN_TTL = 14 * 60 * 1000; // 14 min max
            const startTime = Date.now();

            // Process in background and send follow-up
            setImmediate(async () => {
                try {
                    const aiResult = await messageRouterModule.processMessageLocally(stdMessage);
                    const replyText = aiResult?.text;

                    if (Date.now() - startTime > DISCORD_TOKEN_TTL) {
                        console.warn('[Discord] Interaction token expiró antes de responder');
                        return; // Discord ya no aceptará el PATCH
                    }

                    const axios = require('axios');
                    const appId = body.application_id || process.env.DISCORD_APP_ID; // Fallback
                    await axios.patch(
                        `https://discord.com/api/v10/webhooks/${appId}/${body.token}/messages/@original`,
                        { content: replyText || '✅ Procesado' },
                        { headers: { 'Content-Type': 'application/json' }, timeout: 10000 }
                    );
                } catch (followUpErr) {
                    logError('[Discord] Follow-up error:', followUpErr.message);
                }
            });
            return;
        }

        // Fallback: Standard messages (if using Gateway or custom relay)
        if (author && content) {
            const stdMessage = messageRouterModule.createStandardizedMessage(
                'discord',
                author.id,
                content,
                { instanceId, channelId: channel_id, authorName: author.username }
            );
            await messageRouterModule.handleIncomingMessage(stdMessage);
        }

        res.status(200).send('OK');
    } catch (error) {
        logError('[Discord] Webhook error', error);
        res.status(200).send('OK');
    }
});

/**
 * 360Dialog Inbound Webhook Handler
 * Receives WhatsApp messages forwarded by 360Dialog and routes them through ALEX IO.
 * Security: validates webhook secret token (query param or header).
 */
const d360Limiter = require('express-rate-limit')({ windowMs: 60_000, max: 200, message: 'Rate limit exceeded' });

router.post('/360dialog', d360Limiter, async (req, res) => {
    // ── Security: Validate webhook secret ────────────────────────────────────
    const webhookSecret = process.env.DIALOG360_WEBHOOK_SECRET;
    // 14 julio 2026 (auditoría Codex): si el canal está activo (hay API key
    // de 360dialog) pero no se configuró el secreto de webhook en
    // producción, antes se aceptaba tráfico sin ninguna validación --
    // fail-open. Ahora se rechaza (fail-closed) en ese caso.
    if (!webhookSecret && process.env.NODE_ENV === 'production' && process.env.DIALOG360_API_KEY) {
        logError('[360Dialog] ❌ DIALOG360_WEBHOOK_SECRET no configurado en producción con canal activo — rechazando webhook');
        return res.status(401).send('Unauthorized');
    }
    if (webhookSecret) {
        const incomingToken = req.query.token || req.headers['x-360dialog-token'] || '';
        
        // --- TAREA 2: 360dialog timing-safe comparison ---
        const crypto = require('crypto');
        const expectedBuf = Buffer.from(webhookSecret);
        // Pad the received token to match length for safe comparison
        const receivedBuf = Buffer.from(incomingToken.padEnd(expectedBuf.length, '\0').slice(0, expectedBuf.length));
        
        if (!crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
            logError('[360Dialog] ❌ Unauthorized webhook — invalid token (timing-safe)');
            return res.status(401).send('Unauthorized');
        }
    }

    // Always ACK immediately — 360Dialog expects 200 within seconds
    res.status(200).send('OK');

    try {
        const body = req.body;

        // 360Dialog forwards standard WhatsApp Cloud API payloads.
        //
        // ⚠️ WhatsApp Calling: respuesta del usuario al pedido de permiso
        // de llamada. NO se pudo confirmar la forma exacta de este evento
        // contra documentación real de 360dialog/Meta (los fetches a las
        // páginas específicas de Calling devolvieron 404) -- se modeló
        // por analogía con el array `messages` de acá abajo (que sí está
        // confirmado), asumiendo un array `calls` paralelo con un campo
        // de estado. Verificar contra un webhook real antes de depender
        // de esto en producción (CLAUDE.md sección 22 lo documenta).
        if (body?.calls && Array.isArray(body.calls)) {
            const { handleCallPermissionResponse } = require('../services/whatsappCallingService');
            const { supabase: db360 } = require('../services/supabaseClient');
            for (const call of body.calls) {
                const status = (call.event || call.status || '').toLowerCase();
                if (status !== 'call_permission_granted' && status !== 'call_permission_denied') continue;

                const phoneId = body.metadata?.phone_number_id;
                const resolvedInstanceId = phoneId ? await resolveInstanceId('360dialog', phoneId) : null;
                if (!resolvedInstanceId) continue;

                const { data: botRow } = await db360.from('bots').select('tenant_id').eq('id', resolvedInstanceId).maybeSingle();
                if (!botRow?.tenant_id) continue;

                await handleCallPermissionResponse({
                    tenantId: botRow.tenant_id,
                    phone: call.from || call.wa_id,
                    granted: status === 'call_permission_granted'
                });
            }
        }

        if (!body?.messages || !Array.isArray(body.messages)) {
            // Could be a status update — ack silently
            return;
        }

        for (const msg of body.messages) {
            if (msg.type !== 'text' || !msg.text?.body) continue;

            const senderId = msg.from;
            const text = msg.text.body;
            const phoneId = body.metadata?.phone_number_id;

            // Resolve tenant instance from phone number mapping
            const resolvedId = phoneId
                ? await resolveInstanceId('360dialog', phoneId)
                : null;

            const finalInstanceId = resolvedId
                || req.query.instanceId
                || 'multi_360dialog_default';

            logInfo(`[360Dialog] Message from ${senderId}: "${text.substring(0, 80)}" → instance ${finalInstanceId}`);

            const stdMessage = messageRouterModule.createStandardizedMessage(
                '360dialog',
                senderId,
                text,
                {
                    instanceId: finalInstanceId,
                    phoneId,
                    messageId: msg.id,
                    senderName: body.contacts?.[0]?.profile?.name
                }
            );
            await messageRouterModule.handleIncomingMessage(stdMessage);
        }
    } catch (error) {
        logError('[360Dialog] Webhook processing error:', error.message);
    }
});

// GET verification for 360Dialog webhook registration
router.get('/360dialog', (req, res) => {
    const challenge = req.query['hub.challenge'];
    if (challenge) return res.status(200).send(challenge);
    res.status(200).json({ status: '360Dialog webhook endpoint active' });
});

// Fix 7: Rate limit en endpoints de diagnóstico (10 req/min por IP)
const rateLimit = require('express-rate-limit');
const manychatDiagLimiter = rateLimit({ windowMs: 60_000, max: 10,
    message: { error: 'Rate limit exceeded on diagnostic endpoint' } });

router.get('/manychat', manychatDiagLimiter, (req, res) => manychatService.validateConnection(req, res));
router.get('/manychat/blueprint', manychatDiagLimiter, (req, res) => manychatService.getBlueprint(req, res));

router.post('/manychat', async (req, res) => {
    return await manychatService.handleIncomingWebhook(req, res);
});

module.exports = router;

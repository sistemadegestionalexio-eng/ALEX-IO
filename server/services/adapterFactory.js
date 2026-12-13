/**
 * adapterFactory.js
 * Universal factory for communication channel adapters.
 */

const WhatsAppCloudAPI    = require('./whatsappCloudAPI');
const TikTokAdapter       = require('./tiktokAdapter');       // renamed from TikTokAPI for clarity
const WebchatAPI          = require('./webchatAPI');
const FacebookMessengerAPI = require('./facebookMessengerAPI');
const InstagramDirectAPI  = require('./instagramDirectAPI');
const DiscordAdapter      = require('./discordAdapter');      // renamed from DiscordAPI for clarity
const TelegramAdapter     = require('./telegramAdapter');
const TelnyxAdapter       = require('./telnyxAdapter');
const TelnyxWhatsAppAdapter = require('./telnyxWhatsAppAdapter');
const YCloudAdapter         = require('./ycloudAdapter');
const ZernioAdapter         = require('./zernioAdapter');
const LineAdapter         = require('./lineAdapter');
const KakaoAdapter        = require('./kakaoAdapter');
const QQAdapter           = require('./qqAdapter');
const RedditAPI           = require('./redditAPI');
const Dialog360Service    = require('./dialog360Service');
const { loadInstanceConfig } = require('./instanceLoader');
const { logError, logInfo }  = require('../utils/logger');
const { checkAndChargeOverage, isOfficialWhatsAppProvider } = require('./whatsappOverageService');

// In-memory cache for instanced adapters (persistent connections)
const adapterCache = new Map(); // key: instance_id

/**
 * Base class for all messaging adapters
 */
const { UnifyportAdapter } = require('./unifyportAdapter');
const { MessageAdapter } = require('./messageAdapter');

/**
 * Baileys Adapter wrapper (for local/QR sessions)
 * Note: Depends on external socket management for now
 */
class BaileysAdapter extends MessageAdapter {
    constructor(instanceId, socketMap) {
        super();
        this.instanceId = instanceId;
        this.socketMap = socketMap;
    }

    async sendMessage(to, text, options = {}) {
        const sock = this.socketMap.get(this.instanceId);
        if (!sock) throw new Error(`[BaileysAdapter] No active socket for ${this.instanceId}`);
        
        const jid = to.includes('@') ? to : `${to.replace(/\D/g, '')}@s.whatsapp.net`;

        const { mediaUrl, mediaType, ...restOptions } = options;

        // If media is provided, build proper Baileys media payload
        if (mediaUrl) {
            let msg;
            switch (mediaType) {
                case 'image':
                    msg = { image: { url: mediaUrl }, caption: text || undefined, ...restOptions };
                    break;
                case 'video':
                    msg = { video: { url: mediaUrl }, caption: text || undefined, ...restOptions };
                    break;
                case 'audio':
                    msg = { audio: { url: mediaUrl }, mimetype: 'audio/mpeg', ptt: true, ...restOptions };
                    break;
                case 'document':
                    msg = { document: { url: mediaUrl }, mimetype: 'application/pdf', fileName: 'documento.pdf', caption: text || undefined, ...restOptions };
                    break;
                default:
                    // Unknown media type, send as text with link
                    msg = { text: `${text || ''}\n${mediaUrl}`.trim(), ...restOptions };
            }
            return sock.sendMessage(jid, msg);
        }

        // Text-only message
        return sock.sendMessage(jid, { text, ...restOptions });
    }

    async sendVoiceNote(to, buffer, options = {}) {
        const sock = this.socketMap.get(this.instanceId);
        if (!sock) throw new Error(`[BaileysAdapter] No active socket for ${this.instanceId}`);
        
        const jid = to.includes('@') ? to : `${to.replace(/\D/g, '')}@s.whatsapp.net`;
        return sock.sendMessage(jid, {
            audio: buffer,
            mimetype: 'audio/mpeg', // MP3 format from OpenAI
            ptt: false, // Disabling PTT (Voice Note flag) avoids Baileys strict FFmpeg requirements and CDN 400 errors
            ...options
        });
    }
}

/**
 * Convenience method to load config and get adapter in one go.
 */
async function getAdapterByInstanceId(instanceId, socketMap = null) {
    if (!instanceId) return null;
    const config = await loadInstanceConfig(instanceId);
    if (!config) return null;
    return getAdapter(config, socketMap);
}

/**
 * Creates or returns a cached adapter for a given bot configuration.
 * @param {Object} config - Loaded via InstanceLoader
 * @param {Map} [socketMap] - Required for Baileys provider
 * @param {Object} [hooks] - Optional logging/status hooks
 */
function getAdapter(config, socketMap = null, hooks = {}) {
    if (!config || !config.instanceId) return null;

    // Return cached if exists and provider matches
    if (adapterCache.has(config.instanceId)) {
        const cached = adapterCache.get(config.instanceId);
        if (cached.provider === config.provider) return cached.instance;
    }

    try {
        let instance = null;

        switch (config.provider?.toLowerCase()) {
            case 'baileys':
                if (!socketMap) {
                    logError(`[AdapterFactory] Cannot create BaileysAdapter without socketMap for ${config.instanceId}`);
                    return null;
                }
                instance = new BaileysAdapter(config.instanceId, socketMap);
                break;

            case 'whatsapp':
            case 'whatsapp_cloud':
            case 'meta':
                logInfo(`[AdapterFactory] Creating WhatsApp Cloud adapter for ${config.instanceId}`);
                instance = new WhatsAppCloudAPI(config.credentials);
                break;

            case '360dialog':
                logInfo(`[AdapterFactory] Creating 360Dialog adapter for ${config.instanceId}`);
                instance = new Dialog360Service({ apiKey: config.credentials?.dialogApiKey });
                break;
            
            case 'tiktok':
                logInfo(`[AdapterFactory] Creating TikTok adapter for ${config.instanceId}`);
                instance = new TikTokAdapter(config.instanceId, config, hooks);
                break;

            case 'unifyport':
                // TikTok por UnifyPort (QR), sin depender de la app oficial de
                // TikTok. Ver services/unifyportAdapter.js.
                logInfo(`[AdapterFactory] Creating UnifyPort adapter for ${config.instanceId}`);
                instance = new UnifyportAdapter(config.instanceId, config, hooks);
                break;
            
            case 'discord':
                logInfo(`[AdapterFactory] Creating Discord adapter for ${config.instanceId}`);
                instance = new DiscordAdapter(config.instanceId, config, hooks);
                break;

            case 'telegram':
                logInfo(`[AdapterFactory] Creating Telegram adapter for ${config.instanceId}`);
                instance = new TelegramAdapter(config.instanceId, config, hooks);
                break;

            case 'telnyx':
                logInfo(`[AdapterFactory] Creating Telnyx adapter for ${config.instanceId}`);
                instance = new TelnyxAdapter(config.instanceId, config, hooks);
                break;

            case 'telnyx_whatsapp':
                logInfo(`[AdapterFactory] Creating Telnyx WhatsApp adapter for ${config.instanceId}`);
                instance = new TelnyxWhatsAppAdapter({
                    apiKey: config.credentials?.telnyx_api_key || config.credentials?.telnyxApiKey,
                    fromNumber: config.credentials?.telnyx_phone_number || config.credentials?.telnyxPhoneNumber,
                    language: config.credentials?.language
                });
                break;

            case 'ycloud':
                logInfo(`[AdapterFactory] Creating YCloud adapter for ${config.instanceId} (modo: ${config.credentials?.ycloudMode || 'plataforma'})`);
                instance = new YCloudAdapter({
                    wabaId: config.credentials?.wabaId,
                    phoneNumberId: config.credentials?.phoneNumberId,
                    phoneNumber: config.credentials?.phoneNumber,
                    mode: config.credentials?.ycloudMode,
                    apiKey: config.credentials?.apiKey
                });
                break;

            case 'zernio_whatsapp':
            case 'zernio_instagram':
            case 'zernio_facebook':
                logInfo(`[AdapterFactory] Creating Zernio adapter (${config.provider}) for ${config.instanceId}`);
                instance = new ZernioAdapter({
                    accountId: config.credentials?.zernioAccountId,
                    platform: config.credentials?.zernioPlatform || config.provider.replace('zernio_', '')
                });
                break;

            case 'line':
                logInfo(`[AdapterFactory] Creating LINE adapter for ${config.instanceId}`);
                instance = new LineAdapter(config.instanceId, config, hooks);
                break;

            case 'kakao':
                logInfo(`[AdapterFactory] Creating Kakao adapter for ${config.instanceId}`);
                instance = new KakaoAdapter(config.instanceId, config, hooks);
                break;

            case 'qq':
                logInfo(`[AdapterFactory] Creating QQ adapter for ${config.instanceId}`);
                instance = new QQAdapter(config.instanceId, config, hooks);
                break;

            case 'reddit':
                logInfo(`[AdapterFactory] Creating Reddit adapter for ${config.instanceId}`);
                instance = new RedditAPI(config.credentials);
                break;

            case 'webchat':
            case 'web':
                logInfo(`[AdapterFactory] Creating Webchat adapter for ${config.instanceId}`);
                instance = new WebchatAPI(config);
                break;

            case 'messenger':
                logInfo(`[AdapterFactory] Creating Messenger adapter for ${config.instanceId}`);
                instance = new FacebookMessengerAPI(config.credentials);
                break;

            case 'instagram':
                logInfo(`[AdapterFactory] Creating Instagram adapter for ${config.instanceId}`);
                instance = new InstagramDirectAPI(config.credentials);
                break;

            default:
                logError(`[AdapterFactory] Unsupported provider: ${config.provider}`);
                return null;
        }

        // 20 oct 2026: Meta cobra los mensajes de WhatsApp oficial por
        // arriba de 1.000/mes gratis desde el 1 oct 2026 -- decisión del
        // dueño: no se absorbe, se cobra aparte vía créditos prepagos
        // (ver whatsappOverageService.js). Se envuelve sendMessage() UNA
        // sola vez acá, para los providers que realmente facturan contra
        // Meta -- Baileys y el resto de los canales no se tocan.
        if (instance && typeof instance.sendMessage === 'function' && isOfficialWhatsAppProvider(config.provider)) {
            const tenantId = config.tenantId;
            const provider = config.provider;
            const realSendMessage = instance.sendMessage.bind(instance);
            instance.sendMessage = async (to, text, options = {}) => {
                const check = await checkAndChargeOverage(tenantId, provider, to);
                if (!check.allowed) {
                    throw new Error(check.reason);
                }
                return realSendMessage(to, text, options);
            };
        }

        if (instance) {
            adapterCache.set(config.instanceId, { instance, provider: config.provider });
        }

        return instance;
    } catch (err) {
        logError(`[AdapterFactory] Failed to create adapter for ${config.instanceId}`, err);
        return null;
    }
}

/**
 * Clears a specific instance from the cache to force re-initialization.
 * Used for soft-reconnects and credential updates.
 */
function clearAdapterCache(instanceId) {
    if (adapterCache.has(instanceId)) {
        logInfo(`[AdapterFactory] Clearing adapter cache for ${instanceId}`);
        adapterCache.delete(instanceId);
        return true;
    }
    return false;
}

module.exports = { getAdapter, getAdapterByInstanceId, clearAdapterCache, MessageAdapter, BaileysAdapter };

/**
 * tiktokAdapter.js — Adapter TikTok para ALEX IO
 *
 * FIXES v2:
 * - sendMessage pasa credentials del tenant a tiktokAPI (fix multi-tenant)
 * - sendMessage acepta options (mediaUrl, mediaType) para consistencia con otros adapters
 * - checkHealth() agregado para diagnóstico de conexión
 */

const { MessageAdapter } = require('./messageAdapter');
const tiktokAPI = require('./tiktokAPI');
const pino = require('pino');

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });

class TikTokAdapter extends MessageAdapter {
    /**
     * @param {string} instanceId
     * @param {Object} config - Loaded via instanceLoader, includes credentials
     * @param {Object} hooks
     */
    constructor(instanceId, config, hooks = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.hooks = hooks;
        this.provider = 'tiktok';
        // Extract credentials for easy access
        this.credentials = {
            tiktokAppId:     config?.credentials?.tiktokAppId     || process.env.TIKTOK_APP_ID,
            tiktokAppSecret: config?.credentials?.tiktokAppSecret || process.env.TIKTOK_APP_SECRET,
        };
    }

    /**
     * Send a message via TikTok Business API.
     * Passes tenant-specific credentials to avoid shared global token bug.
     * @param {string} to - TikTok open_id of the recipient
     * @param {string} text - Message content
     * @param {Object} options - { mediaUrl, mediaType } (TikTok text-only for now)
     */
    async sendMessage(to, text, options = {}) {
        if (options.mediaUrl) {
            logger.warn({ instanceId: this.instanceId, event: 'tiktok_media_not_supported' },
                'TikTok adapter does not support media messages yet. Sending text only.');
        }
        return tiktokAPI.sendMessage(to, text, this.credentials);
    }

    /**
     * TikTok is webhook-based for inbound — init just sets status.
     */
    async init() {
        logger.info({ instanceId: this.instanceId, event: 'tiktok_adapter_init' },
            'TikTok adapter initialized');
        if (this.hooks.updateSessionStatus) {
            await this.hooks.updateSessionStatus(this.instanceId, 'online', {
                companyName: this.config.companyName,
                provider: 'tiktok'
            });
        }
    }

    /**
     * Health check — verifies token can be obtained.
     */
    async checkHealth() {
        try {
            await tiktokAPI.getAccessToken(
                this.credentials.tiktokAppId,
                this.credentials.tiktokAppSecret
            );
            return { status: 'healthy', platform: 'tiktok', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.message, platform: 'tiktok', timestamp: new Date().toISOString() };
        }
    }

    /**
     * Normalize TikTok webhook payload to ALEX IO standardized format.
     */
    static normalizePayload(body, requestId) {
        const userId = body?.data?.sender?.id
            || body?.open_id
            || body?.user_id;

        if (!userId) {
            throw Object.assign(new Error('Missing TikTok user identifier'), { status: 400 });
        }

        const text = body?.data?.message?.text
            || body?.message?.text
            || body?.text
            || '';

        if (!text) {
            logger.warn({ requestId, event: 'tiktok_empty_message', userId },
                'No message text found in TikTok payload');
        }

        let instanceId = null;
        let instanceSource = null;

        if (body.instanceId)     { instanceId = body.instanceId; instanceSource = 'instanceId'; }
        else if (body.seller_id) { instanceId = body.seller_id;  instanceSource = 'seller_id'; }
        else if (body.shop_id)   { instanceId = body.shop_id;    instanceSource = 'shop_id'; }
        else if (body.open_id)   { instanceId = body.open_id;    instanceSource = 'open_id'; }

        if (instanceSource && instanceSource !== 'instanceId') {
            logger.warn({ requestId, event: 'tiktok_instanceid_fallback', field_used: instanceSource },
                `instanceId not in payload, using ${instanceSource} as fallback`);
        }

        return { userId, text, instanceId, instanceSource };
    }
}

module.exports = TikTokAdapter;

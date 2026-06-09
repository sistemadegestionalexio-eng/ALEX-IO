const axios = require('axios');
const { MessageAdapter } = require('./messageAdapter');
const { logError, logInfo } = require('../utils/logger');
const { trackEvent } = require('./observability');
const crypto = require('crypto');

class LineAdapter extends MessageAdapter {
    /**
     * @param {string} instanceId
     * @param {Object} config - Configuración cargada de la DB
     */
    constructor(instanceId, config = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.token = config.credentials?.line_channel_access_token || config.credentials?.lineChannelAccessToken || process.env.LINE_CHANNEL_ACCESS_TOKEN;
        this.baseUrl = 'https://api.line.me/v2/bot/message';
    }

    /**
     * @param {string} to - User ID destino
     * @param {string} text - Contenido del mensaje
     * @param {Object} options - replyToken, mediaUrl, etc.
     */
    async sendMessage(to, text, options = {}) {
        if (!this.token) {
            logError(`[LineAdapter] Error: Faltan credenciales para la instancia ${this.instanceId}`);
            throw new Error('LINE credentials missing');
        }

        const start = Date.now();
        try {
            const isReply = !!options.replyToken;
            logInfo(`[LineAdapter] Enviando mensaje a LINE (${to}). Modo: ${isReply ? 'reply' : 'push'}`);
            
            const endpoint = isReply ? `${this.baseUrl}/reply` : `${this.baseUrl}/push`;
            
            const messageObj = {
                type: 'text',
                text: text
            };

            // Simplificación: si hay mediaUrl lo mandamos como imagen por defecto
            if (options.mediaUrl) {
                messageObj.type = 'image';
                messageObj.originalContentUrl = options.mediaUrl;
                messageObj.previewImageUrl = options.mediaUrl;
            }

            const payload = isReply ? {
                replyToken: options.replyToken,
                messages: [messageObj]
            } : {
                to: to,
                messages: [messageObj]
            };

            const response = await axios.post(endpoint, payload, {
                headers: {
                    'Authorization': `Bearer ${this.token}`,
                    'Content-Type': 'application/json'
                }
            });

            logInfo(`[LineAdapter] Mensaje enviado con éxito.`);

            return {
                success: true,
                platform: 'line',
                timestamp: new Date().toISOString()
            };

        } catch (error) {
            const errorMsg = error.response?.data?.message || error.message;
            logError(`[LineAdapter] Error enviando mensaje a LINE (${to}):`, errorMsg);
            
            trackEvent({
                event_id: crypto.randomUUID(),
                timestamp: new Date().toISOString(),
                instance_id: this.instanceId,
                channel: 'line',
                direction: 'outbound',
                status: 'error',
                error_message: errorMsg,
                latency_ms: Date.now() - start
            });

            throw error;
        }
    }

    async checkHealth() {
        try {
            if (!this.token) return { status: 'unhealthy', error: 'Missing Token' };
            await axios.get(`https://api.line.me/v2/bot/info`, {
                headers: { 'Authorization': `Bearer ${this.token}` }
            });
            return { status: 'healthy', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.message, timestamp: new Date().toISOString() };
        }
    }

    capabilities() {
        return { platform: 'line', audio: true, templates: true, buttons: true };
    }
}

module.exports = LineAdapter;

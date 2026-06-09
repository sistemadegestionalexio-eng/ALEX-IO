const axios = require('axios');
const { MessageAdapter } = require('./messageAdapter');
const { logError, logInfo } = require('../utils/logger');
const { trackEvent } = require('./observability');
const crypto = require('crypto');

class TelegramAdapter extends MessageAdapter {
    /**
     * @param {string} instanceId
     * @param {Object} config - Configuración cargada de la DB
     */
    constructor(instanceId, config = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.token = config.credentials?.telegram_bot_token || config.credentials?.botToken || process.env.TELEGRAM_BOT_TOKEN;
        this.baseUrl = `https://api.telegram.org/bot${this.token}`;
    }

    /**
     * @param {string} to - Chat ID de Telegram
     * @param {string} text - Contenido del mensaje
     * @param {Object} options - mediaUrl, etc.
     */
    async sendMessage(to, text, options = {}) {
        if (!this.token) {
            logError(`[TelegramAdapter] Error: No hay botToken configurado para la instancia ${this.instanceId}`);
            throw new Error('Bot token missing');
        }

        const start = Date.now();
        try {
            logInfo(`[TelegramAdapter] Enviando mensaje a Telegram chat: ${to}`);
            
            let endpoint = '/sendMessage';
            let payload = { chat_id: to, text: text || '' };

            if (options.mediaUrl) {
                const isPhoto = /\.(jpg|jpeg|png|gif)$/i.test(options.mediaUrl);
                const isAudio = /\.(ogg|mp3|wav)$/i.test(options.mediaUrl);
                
                if (isAudio) {
                    endpoint = '/sendVoice';
                    payload = { chat_id: to, voice: options.mediaUrl, caption: text };
                } else if (isPhoto) {
                    endpoint = '/sendPhoto';
                    payload = { chat_id: to, photo: options.mediaUrl, caption: text };
                } else {
                    endpoint = '/sendDocument';
                    payload = { chat_id: to, document: options.mediaUrl, caption: text };
                }
            }

            const response = await axios.post(`${this.baseUrl}${endpoint}`, payload);

            logInfo(`[TelegramAdapter] Mensaje enviado con éxito. ID: ${response.data.result.message_id}`);

            return {
                success: true,
                messageId: response.data.result.message_id,
                platform: 'telegram',
                timestamp: new Date().toISOString()
            };

        } catch (error) {
            const errorMsg = error.response?.data?.description || error.message;
            logError(`[TelegramAdapter] Error enviando mensaje a Telegram (${to}):`, errorMsg);
            
            trackEvent({
                event_id: crypto.randomUUID(),
                timestamp: new Date().toISOString(),
                instance_id: this.instanceId,
                channel: 'telegram',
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
            await axios.get(`${this.baseUrl}/getMe`);
            return { status: 'healthy', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.message, timestamp: new Date().toISOString() };
        }
    }

    capabilities() {
        return { platform: 'telegram', audio: true, templates: false, buttons: true };
    }
}

module.exports = TelegramAdapter;

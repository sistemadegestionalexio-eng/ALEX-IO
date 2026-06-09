const axios = require('axios');
const { MessageAdapter } = require('./messageAdapter');
const { logError, logInfo } = require('../utils/logger');
const { trackEvent } = require('./observability');
const crypto = require('crypto');

class TelnyxAdapter extends MessageAdapter {
    /**
     * @param {string} instanceId
     * @param {Object} config - Configuración cargada de la DB
     */
    constructor(instanceId, config = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.apiKey = config.credentials?.telnyx_api_key || config.credentials?.telnyxApiKey || process.env.TELNYX_API_KEY;
        this.phoneNumber = config.credentials?.telnyx_phone_number || config.credentials?.telnyxPhoneNumber || process.env.TELNYX_PHONE_NUMBER;
        this.baseUrl = 'https://api.telnyx.com/v2';
    }

    /**
     * @param {string} to - Número de teléfono destino
     * @param {string} text - Contenido del mensaje
     * @param {Object} options - mediaUrl, etc.
     */
    async sendMessage(to, text, options = {}) {
        if (!this.apiKey || !this.phoneNumber) {
            logError(`[TelnyxAdapter] Error: Faltan credenciales para la instancia ${this.instanceId}`);
            throw new Error('Telnyx credentials missing');
        }

        const start = Date.now();
        try {
            logInfo(`[TelnyxAdapter] Enviando SMS/MMS a: ${to}`);
            
            const payload = {
                from: this.phoneNumber,
                to: to,
                text: text
            };

            if (options.mediaUrl) {
                payload.media_urls = [options.mediaUrl];
                payload.subject = 'Archivo adjunto';
            }

            const response = await axios.post(`${this.baseUrl}/messages`, payload, {
                headers: {
                    'Authorization': `Bearer ${this.apiKey}`,
                    'Content-Type': 'application/json'
                }
            });

            logInfo(`[TelnyxAdapter] Mensaje enviado con éxito. ID: ${response.data.data.id}`);

            return {
                success: true,
                messageId: response.data.data.id,
                platform: 'telnyx',
                timestamp: new Date().toISOString()
            };

        } catch (error) {
            const errorMsg = error.response?.data?.errors?.[0]?.detail || error.message;
            logError(`[TelnyxAdapter] Error enviando mensaje a Telnyx (${to}):`, errorMsg);
            
            trackEvent({
                event_id: crypto.randomUUID(),
                timestamp: new Date().toISOString(),
                instance_id: this.instanceId,
                channel: 'telnyx',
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
            if (!this.apiKey) return { status: 'unhealthy', error: 'Missing API Key' };
            await axios.get(`${this.baseUrl}/phone_numbers`, {
                headers: { 'Authorization': `Bearer ${this.apiKey}` }
            });
            return { status: 'healthy', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.message, timestamp: new Date().toISOString() };
        }
    }

    capabilities() {
        return { platform: 'telnyx', audio: false, templates: true, buttons: false, sms: true };
    }
}

module.exports = TelnyxAdapter;

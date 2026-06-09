const axios = require('axios');
const { MessageAdapter } = require('./messageAdapter');
const { logError, logInfo } = require('../utils/logger');
const { trackEvent } = require('./observability');
const crypto = require('crypto');
const supabase = require('../supabaseClient');

class QQAdapter extends MessageAdapter {
    constructor(instanceId, config = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.appId = config.credentials?.qq_app_id || config.credentials?.qqAppId || process.env.QQ_APP_ID;
        this.appSecret = config.credentials?.qq_app_secret || config.credentials?.qqAppSecret || process.env.QQ_APP_SECRET;
        this.baseUrl = 'https://api.sgroup.qq.com';
        this.accessToken = null;
        this.tokenExpiresAt = 0;
    }

    async getAccessToken() {
        if (this.accessToken && Date.now() < this.tokenExpiresAt) {
            return this.accessToken;
        }

        logInfo(`[QQAdapter] Solicitando nuevo Access Token para ${this.appId}`);
        try {
            const response = await axios.post('https://bots.qq.com/app/getAppAccessToken', {
                appId: this.appId,
                clientSecret: this.appSecret
            });
            this.accessToken = response.data.access_token;
            // Restamos 60s por seguridad
            this.tokenExpiresAt = Date.now() + (response.data.expires_in - 60) * 1000;
            return this.accessToken;
        } catch (error) {
            logError(`[QQAdapter] Error obteniendo token: ${error.response?.data?.message || error.message}`);
            throw new Error('No se pudo obtener el token de QQ');
        }
    }

    async sendMessage(to, text, options = {}) {
        if (!this.appId || !this.appSecret) {
            logError(`[QQAdapter] Faltan credenciales para ${this.instanceId}`);
            throw new Error('QQ credentials missing');
        }

        const start = Date.now();
        try {
            const token = await this.getAccessToken();
            // QQ requiere enviar mensajes C2C (Client to Client) mediante el openid del usuario
            // Si options.qqMsgId existe, significa que es una respuesta directa (reply)
            const endpoint = `${this.baseUrl}/v2/users/${to}/messages`;

            const payload = {
                content: text,
                msg_type: 0 // 0 = Texto
            };

            if (options.qqMsgId) {
                payload.msg_id = options.qqMsgId;
            }

            const response = await axios.post(endpoint, payload, {
                headers: {
                    'Authorization': `QQBot ${token}`,
                    'Content-Type': 'application/json'
                }
            });

            logInfo(`[QQAdapter] Mensaje enviado con éxito a QQ (${to}).`);

            return {
                success: true,
                platform: 'qq',
                timestamp: new Date().toISOString(),
                messageId: response.data.id
            };

        } catch (error) {
            const errorMsg = error.response?.data?.message || error.message;
            logError(`[QQAdapter] Error enviando mensaje a QQ (${to}):`, errorMsg);
            
            trackEvent({
                event_id: crypto.randomUUID(),
                timestamp: new Date().toISOString(),
                instance_id: this.instanceId,
                channel: 'qq',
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
            if (!this.appId || !this.appSecret) return { status: 'unhealthy', error: 'Missing Credentials' };
            await this.getAccessToken(); // Prueba básica de obtención de token
            return { status: 'healthy', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.message, timestamp: new Date().toISOString() };
        }
    }

    capabilities() {
        return { platform: 'qq', audio: false, templates: false, buttons: false };
    }
}

module.exports = QQAdapter;

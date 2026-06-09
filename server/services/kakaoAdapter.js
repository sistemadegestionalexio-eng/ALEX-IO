const axios = require('axios');
const { MessageAdapter } = require('./messageAdapter');
const { logError, logInfo } = require('../utils/logger');
const { trackEvent } = require('./observability');
const crypto = require('crypto');

class KakaoAdapter extends MessageAdapter {
    /**
     * @param {string} instanceId
     * @param {Object} config - Configuración cargada de la DB
     */
    constructor(instanceId, config = {}) {
        super();
        this.instanceId = instanceId;
        this.config = config;
        this.adminKey = config.credentials?.kakao_admin_key || config.credentials?.kakaoAdminKey || process.env.KAKAO_ADMIN_KEY;
        this.channelId = config.credentials?.kakao_channel_id || config.credentials?.kakaoChannelId || process.env.KAKAO_CHANNEL_ID;
        this.baseUrl = 'https://kapi.kakao.com/v1/api/talk/friends/message/send';
    }

    /**
     * Envía un mensaje Push (proactivo) a un usuario de KakaoTalk
     * Nota: La respuesta regular (reply) se hace directamente en el webhook síncrono.
     * @param {string} to - User UUID
     * @param {string} text - Contenido del mensaje
     * @param {Object} options - Opciones de templates o media
     */
    async sendMessage(to, text, options = {}) {
        if (!this.adminKey) {
            logError(`[KakaoAdapter] Error: Faltan credenciales para la instancia ${this.instanceId}`);
            throw new Error('Kakao credentials missing');
        }

        const start = Date.now();
        try {
            logInfo(`[KakaoAdapter] Enviando mensaje push a Kakao (${to})`);

            const templateObject = {
                object_type: 'text',
                text: text,
                link: {} // link requerido por el schema básico de texto
            };

            if (options.buttons && Array.isArray(options.buttons)) {
                templateObject.buttons = options.buttons.map(b => ({
                    title: b.title,
                    link: { web_url: b.url || '', mobile_web_url: b.url || '' }
                }));
            }

            const payload = {
                receiver_uuids: `["${to}"]`,
                template_object: JSON.stringify(templateObject)
            };

            const response = await axios.post(this.baseUrl, new URLSearchParams(payload).toString(), {
                headers: {
                    'Authorization': `KakaoAK ${this.adminKey}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            });

            logInfo(`[KakaoAdapter] Mensaje enviado con éxito.`);

            return {
                success: true,
                platform: 'kakao',
                timestamp: new Date().toISOString()
            };

        } catch (error) {
            const errorMsg = error.response?.data?.msg || error.message;
            logError(`[KakaoAdapter] Error enviando mensaje a Kakao (${to}):`, errorMsg);
            
            trackEvent({
                event_id: crypto.randomUUID(),
                timestamp: new Date().toISOString(),
                instance_id: this.instanceId,
                channel: 'kakao',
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
            if (!this.adminKey) return { status: 'unhealthy', error: 'Missing Admin Key' };
            await axios.get(`https://kapi.kakao.com/v1/user/me`, {
                headers: { 'Authorization': `KakaoAK ${this.adminKey}` }
            });
            return { status: 'healthy', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.response?.data?.msg || e.message, timestamp: new Date().toISOString() };
        }
    }

    capabilities() {
        return { platform: 'kakao', audio: false, templates: true, buttons: true };
    }
}

module.exports = KakaoAdapter;

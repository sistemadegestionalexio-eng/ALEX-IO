/**
 * server/services/telnyxWhatsAppAdapter.js
 *
 * Adapter de MENSAJERÍA de WhatsApp vía Telnyx -- Telnyx es un BSP
 * (Business Solution Provider) completo, no solo SMS/Calling (hallazgo
 * del 11 julio 2026, ver CLAUDE.md). Mismo patrón que `dialog360Service.js`
 * (misma forma de clase, mismos métodos `sendMessage`/`sendTemplateMessage`)
 * para que `sendFollowUp()` en `followUpAgentService.js` lo detecte sin
 * cambios -- ya chequea genéricamente `typeof adapter.sendTemplateMessage`.
 *
 * Endpoint y payload confirmados contra
 * developers.telnyx.com/docs/messaging/whatsapp/send-messages (fetch
 * real, no inventado): `POST /v2/messages/whatsapp`, con
 * `whatsapp_message: { type, text|template }`. Distinto de
 * `telnyxAdapter.js` (SMS/MMS por `POST /v2/messages`) -- son sub-recursos
 * separados de la misma API de Telnyx, por eso es un archivo aparte, no
 * una extensión del adapter de SMS.
 *
 * Se agrega como OPCIÓN nueva para tenants -- no reemplaza ni migra a los
 * tenants que ya usan 360dialog. Ver CLAUDE.md sección 23 para la
 * decisión de negocio pendiente sobre consolidar todo en un solo BSP.
 */

const axios = require('axios');

class TelnyxWhatsAppAdapter {
    /**
     * @param {Object} config
     * @param {string} config.apiKey
     * @param {string} config.fromNumber - Número de Telnyx con WhatsApp habilitado (E.164)
     */
    constructor(config = {}) {
        this.apiKey = config.apiKey || process.env.TELNYX_API_KEY;
        this.fromNumber = config.fromNumber || config.telnyxPhoneNumber || process.env.TELNYX_PHONE_NUMBER;
        this.baseUrl = config.baseUrl || 'https://api.telnyx.com/v2';
        this.language = config.language || 'es';
    }

    /**
     * Texto libre (dentro de la ventana de 24hs -- misma regla de Meta
     * que aplica a cualquier BSP, Telnyx no la cambia).
     */
    async sendMessage(to, text, options = {}) {
        if (!this.apiKey || !this.fromNumber) {
            throw new Error('TelnyxWhatsAppAdapter: faltan credenciales (apiKey / fromNumber)');
        }

        const whatsappMessage = options.mediaUrl
            ? { type: this._mediaTypeFor(options.mediaType), [this._mediaTypeFor(options.mediaType)]: { link: options.mediaUrl, caption: text || undefined } }
            : { type: 'text', text: { body: text, preview_url: false } };

        try {
            const response = await axios.post(`${this.baseUrl}/messages/whatsapp`, {
                from: this.fromNumber,
                to,
                whatsapp_message: whatsappMessage
            }, {
                headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
                timeout: 15000
            });
            return response.data;
        } catch (error) {
            const errMsg = error.response?.data?.errors?.[0]?.detail || error.message;
            console.error('❌ [TelnyxWhatsAppAdapter] Error enviando mensaje:', errMsg);
            throw error;
        }
    }

    /**
     * Message Template aprobado. `language` acá es un string simple
     * ('es'), como en el resto del proyecto -- se traduce a la forma
     * `{policy, code}` que espera Telnyx internamente.
     */
    async sendTemplateMessage(to, templateName, components = [], language = null) {
        if (!this.apiKey || !this.fromNumber) {
            throw new Error('TelnyxWhatsAppAdapter: faltan credenciales (apiKey / fromNumber)');
        }

        try {
            const response = await axios.post(`${this.baseUrl}/messages/whatsapp`, {
                from: this.fromNumber,
                to,
                whatsapp_message: {
                    type: 'template',
                    template: {
                        name: templateName,
                        language: { policy: 'deterministic', code: language || this.language },
                        components: components && components.length > 0 ? components : undefined
                    }
                }
            }, {
                headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
                timeout: 15000
            });
            return response.data;
        } catch (error) {
            const errMsg = error.response?.data?.errors?.[0]?.detail || error.message;
            console.error('❌ [TelnyxWhatsAppAdapter] Error enviando template:', errMsg);
            throw error;
        }
    }

    async checkHealth() {
        try {
            if (!this.apiKey) return { status: 'unhealthy', error: 'Missing API Key' };
            await axios.get(`${this.baseUrl}/phone_numbers`, { headers: { Authorization: `Bearer ${this.apiKey}` } });
            return { status: 'healthy', timestamp: new Date().toISOString() };
        } catch (e) {
            return { status: 'unhealthy', error: e.message, timestamp: new Date().toISOString() };
        }
    }

    capabilities() {
        return { platform: 'telnyx_whatsapp', audio: false, templates: true, buttons: true, sms: false };
    }

    _mediaTypeFor(mediaType) {
        if (['image', 'video', 'document', 'audio', 'sticker'].includes(mediaType)) return mediaType;
        return 'document';
    }
}

module.exports = TelnyxWhatsAppAdapter;

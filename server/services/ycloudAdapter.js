/**
 * server/services/ycloudAdapter.js
 *
 * Adapter de envío para WhatsApp conectado vía YCloud (BSP, WhatsApp
 * Business App Coexistence -- ver routes/saas/ycloudRoutes.js para el
 * flujo de conexión). Mismo patrón de clase que TelnyxWhatsAppAdapter/
 * Dialog360Service.
 *
 * Endpoint confirmado contra docs.ycloud.com (24 agosto 2026, no
 * inventado): `POST /v2/whatsapp/messages`, body
 * `{from, to, type, text:{body}}`, respuesta `{id, status}`.
 *
 * Modo BYO (12 dic 2026, decisión del dueño -- ver docs/PENDIENTES-ALEXIO.md
 * punto 0): la API Key (`YCLOUD_API_KEY`) de entorno es la cuenta de LA
 * PLATAFORMA, compartida -- hoy todos los comercios mandan contra ella y el
 * dueño paga el consumo de todos. `config.mode === 'propia'` es el modo
 * nuevo: cada comercio trae su propia cuenta/clave de YCloud y paga su
 * propio consumo. Fail-closed a propósito (mismo criterio que ZN1): en modo
 * `propia`, si no hay `apiKey` del comercio, esto nunca cae a la clave
 * global -- revienta en el constructor. Lo contrario (caer calladito a la
 * clave de la plataforma cuando al comercio le falta la suya) es
 * exactamente el agujero que esta decisión busca cerrar: el dueño seguiría
 * pagando sin enterarse.
 *
 * `from`: CONFIRMADO (29 agosto 2026, doc real de Partner Center) que la
 * respuesta del bind (`ycloudRoutes.js`) siempre trae `phoneNumber` (el
 * E.164 real) -- se usa ese valor como `from`. El fallback a
 * `phoneNumberId` solo debería activarse si una integración vieja quedó
 * bindeada antes de este fix, sin `phoneNumber` guardado.
 */

const axios = require('axios');

class YCloudAdapter {
    /**
     * @param {Object} config
     * @param {string} config.wabaId
     * @param {string} config.phoneNumberId
     * @param {string} [config.phoneNumber] - Número real E.164, si el bind lo devolvió
     * @param {string} [config.mode] - 'propia' | 'plataforma' (default)
     * @param {string} [config.apiKey] - Clave propia del comercio, requerida si mode === 'propia'
     */
    constructor(config = {}) {
        this.mode = config.mode === 'propia' ? 'propia' : 'plataforma';

        if (this.mode === 'propia') {
            if (!config.apiKey) {
                throw new Error('YCloudAdapter: modo "propia" requiere la apiKey propia del comercio -- no se usa la clave global de la plataforma.');
            }
            this.apiKey = config.apiKey;
        } else {
            this.apiKey = config.apiKey || process.env.YCLOUD_API_KEY;
        }

        this.wabaId = config.wabaId;
        this.phoneNumberId = config.phoneNumberId;
        this.fromNumber = config.phoneNumber || config.phoneNumberId;
        this.baseUrl = config.baseUrl || 'https://api.ycloud.com/v2';

        if (!config.phoneNumber && config.phoneNumberId) {
            console.warn(`⚠️ [YCloudAdapter] Sin número real (phoneNumber) para waba ${this.wabaId} -- usando phoneNumberId como 'from'. Confirmar contra el primer envío real si esto funciona.`);
        }
    }

    async sendMessage(to, text, options = {}) {
        if (!this.apiKey || !this.fromNumber) {
            throw new Error('YCloudAdapter: faltan credenciales (apiKey / fromNumber)');
        }

        const message = options.mediaUrl
            ? { type: this._mediaTypeFor(options.mediaType), [this._mediaTypeFor(options.mediaType)]: { link: options.mediaUrl, caption: text || undefined } }
            : { type: 'text', text: { body: text, preview_url: false } };

        try {
            const response = await axios.post(`${this.baseUrl}/whatsapp/messages`, {
                from: this.fromNumber,
                to,
                ...message
            }, {
                headers: { 'X-API-Key': this.apiKey, 'Content-Type': 'application/json' },
                timeout: 15000
            });
            return response.data;
        } catch (error) {
            const errMsg = error.response?.data?.message || error.response?.data?.error || error.message;
            console.error('❌ [YCloudAdapter] Error enviando mensaje:', errMsg);
            throw error;
        }
    }

    async sendTemplateMessage(to, templateName, components = [], language = 'es') {
        if (!this.apiKey || !this.fromNumber) {
            throw new Error('YCloudAdapter: faltan credenciales (apiKey / fromNumber)');
        }

        try {
            const response = await axios.post(`${this.baseUrl}/whatsapp/messages`, {
                from: this.fromNumber,
                to,
                type: 'template',
                template: {
                    name: templateName,
                    language: { code: language },
                    components: components && components.length > 0 ? components : undefined
                }
            }, {
                headers: { 'X-API-Key': this.apiKey, 'Content-Type': 'application/json' },
                timeout: 15000
            });
            return response.data;
        } catch (error) {
            const errMsg = error.response?.data?.message || error.response?.data?.error || error.message;
            console.error('❌ [YCloudAdapter] Error enviando template:', errMsg);
            throw error;
        }
    }

    capabilities() {
        return { platform: 'ycloud', audio: false, templates: true, buttons: false, sms: false };
    }

    _mediaTypeFor(mediaType) {
        if (['image', 'video', 'document', 'audio', 'sticker'].includes(mediaType)) return mediaType;
        return 'document';
    }
}

module.exports = YCloudAdapter;

/**
 * server/services/zernioAdapter.js
 *
 * Adapter de envío para WhatsApp/Instagram/Facebook conectados vía Zernio
 * (BSP unificado -- ver routes/saas/zernioConnectAdmin.js para el flujo de
 * conexión). Una instancia de este adapter sirve a UNA plataforma
 * (config.platform), igual que el resto de los adapters del proyecto.
 *
 * Confirmado contra el spec OpenAPI real de Zernio (29 agosto 2026):
 *   - Envío: `POST /v1/inbox/conversations` con {accountId, participantId,
 *     message} -- "If a conversation already exists with the recipient,
 *     the message is added to the existing thread" (nuestro caso normal:
 *     el bot responde a un mensaje real, la conversación ya existe y la
 *     ventana de 24hs está abierta).
 *   - Para WhatsApp fuera de la ventana de 24hs (sin conversación previa
 *     abierta), Zernio devuelve `code: 'TEMPLATE_REQUIRED'` -- hay que usar
 *     sendTemplateMessage() en su lugar (mismo patrón ya establecido en
 *     followUpAgentService.js para Telnyx/360dialog).
 *   - `templateParams` es un ARRAY PLANO de valores (no la estructura
 *     anidada {type, parameters} de Meta) -- se aplana acá a partir de los
 *     `components` estilo Meta que ya arma el resto del proyecto.
 */

const axios = require('axios');
const { ZERNIO_API_BASE, getZernioApiKey } = require('../utils/zernioConnect');

class ZernioAdapter {
    /**
     * @param {Object} config
     * @param {string} config.accountId - Zernio social account id (de la conexión OAuth)
     * @param {string} config.platform - 'whatsapp' | 'instagram' | 'facebook'
     */
    constructor(config = {}) {
        this.apiKey = getZernioApiKey();
        this.accountId = config.accountId;
        this.platform = config.platform || 'whatsapp';
    }

    async sendMessage(to, text, options = {}) {
        if (!this.apiKey || !this.accountId) {
            throw new Error('ZernioAdapter: faltan credenciales (apiKey / accountId)');
        }

        const body = { accountId: this.accountId, participantId: to, message: text };

        try {
            const response = await axios.post(`${ZERNIO_API_BASE}/inbox/conversations`, body, {
                headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
                timeout: 15000
            });
            return response.data;
        } catch (error) {
            const code = error.response?.data?.code;
            const errMsg = error.response?.data?.error || error.response?.data?.message || error.message;
            if (code === 'TEMPLATE_REQUIRED') {
                console.error(`⚠️ [ZernioAdapter] ${this.platform} fuera de la ventana de 24hs sin template -- usar sendTemplateMessage()`);
            }
            console.error('❌ [ZernioAdapter] Error enviando mensaje:', errMsg);
            throw error;
        }
    }

    async sendTemplateMessage(to, templateName, components = [], language = 'en') {
        if (!this.apiKey || !this.accountId) {
            throw new Error('ZernioAdapter: faltan credenciales (apiKey / accountId)');
        }

        const templateParams = [];
        for (const comp of (components || [])) {
            for (const p of (comp.parameters || [])) {
                if (p?.text !== undefined) templateParams.push(String(p.text));
            }
        }

        try {
            const response = await axios.post(`${ZERNIO_API_BASE}/inbox/conversations`, {
                accountId: this.accountId,
                participantId: to,
                templateName,
                templateLanguage: language,
                templateParams: templateParams.length > 0 ? templateParams : undefined
            }, {
                headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
                timeout: 15000
            });
            return response.data;
        } catch (error) {
            const errMsg = error.response?.data?.error || error.response?.data?.message || error.message;
            console.error('❌ [ZernioAdapter] Error enviando template:', errMsg);
            throw error;
        }
    }

    /**
     * Documento adjunto (ej. PDF de cotización, ver alexBrain.js) -- mismo
     * patrón de multipart nativo (FormData/Blob, sin el paquete form-data)
     * ya usado en facebookMessengerAPI.js/instagramDirectAPI.js.
     */
    async sendDocument(to, buffer, filename = 'documento.pdf') {
        if (!this.apiKey || !this.accountId) {
            throw new Error('ZernioAdapter: faltan credenciales (apiKey / accountId)');
        }

        try {
            const form = new FormData();
            form.append('accountId', this.accountId);
            form.append('participantId', to);
            form.append('attachment', new Blob([buffer], { type: 'application/pdf' }), filename);

            const response = await axios.post(`${ZERNIO_API_BASE}/inbox/conversations`, form, {
                headers: { Authorization: `Bearer ${this.apiKey}` },
                timeout: 20000
            });
            return response.data;
        } catch (error) {
            const errMsg = error.response?.data?.error || error.response?.data?.message || error.message;
            console.error('❌ [ZernioAdapter] Error enviando documento:', errMsg);
            throw error;
        }
    }

    capabilities() {
        return { platform: this.platform, audio: false, templates: this.platform === 'whatsapp', buttons: true, sms: false };
    }
}

module.exports = ZernioAdapter;

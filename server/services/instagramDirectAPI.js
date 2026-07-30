/**
 * instagramDirectAPI.js
 * Conector para la API de Instagram Direct (IGDM).
 */
const axios = require('axios');
const { logError, logInfo } = require('../utils/logger');

class InstagramDirectAPI {
    /**
     * @param {string} accessToken
     * @param {string} [apiVersion]
     */
    constructor(credentials, apiVersion = 'v19.0') {
        const token = typeof credentials === 'string'
            ? credentials
            : credentials?.pageAccessToken || credentials?.metaAccessToken || credentials?.accessToken;
        this.accessToken = token || process.env.IG_ACCESS_TOKEN;
        this.apiVersion = apiVersion;
    }

    /**
     * Contract implementation
     */
    capabilities() {
        return {
            platform: 'instagram',
            audio: false,
            templates: false,
            buttons: true
        };
    }

    /**
     * Envía un mensaje a un usuario a través de Instagram Direct
     */
    async sendMessage(recipientId, text) {
        if (!this.accessToken) throw new Error('Missing IG Access Token');
        try {
            const url = `https://graph.facebook.com/${this.apiVersion}/me/messages?access_token=${this.accessToken}`;
            const data = {
                recipient: { id: recipientId },
                message: { text: text },
                messaging_type: "RESPONSE"
            };

            await axios.post(url, data);
            logInfo(`[Instagram] Mensaje enviado a ${recipientId}`);
        } catch (error) {
            logError(`[Instagram] Error enviando mensaje a ${recipientId}`, error.response?.data || error.message);
        }
    }

    /**
     * Envía un archivo (ej. PDF de cotización) como adjunto real -- mismo
     * mecanismo que Messenger (misma Send API de Meta, multipart con los
     * bytes reales en `filedata`, no una URL hosteada).
     */
    async sendDocument(recipientId, buffer, filename = 'documento.pdf') {
        if (!this.accessToken) throw new Error('Missing IG Access Token');
        try {
            const url = `https://graph.facebook.com/${this.apiVersion}/me/messages?access_token=${this.accessToken}`;
            const form = new FormData();
            form.append('recipient', JSON.stringify({ id: recipientId }));
            form.append('message', JSON.stringify({ attachment: { type: 'file', payload: { is_reusable: false } } }));
            form.append('filedata', new Blob([buffer], { type: 'application/pdf' }), filename);

            await axios.post(url, form);
            logInfo(`[Instagram] Documento enviado a ${recipientId}`);
        } catch (error) {
            logError(`[Instagram] Error enviando documento a ${recipientId}`, error.response?.data || error.message);
            throw error;
        }
    }
}

module.exports = InstagramDirectAPI;

/**
 * facebookMessengerAPI.js
 * Conector para la API de mensajería de Facebook Pages.
 */
const axios = require('axios');
const { logError, logInfo } = require('../utils/logger');

class FacebookMessengerAPI {
    /**
     * @param {string|Object} credentials
     * @param {string} [apiVersion]
     */
    constructor(credentials, apiVersion = 'v19.0') {
        let token = typeof credentials === 'string' ? credentials : credentials?.pageAccessToken || credentials?.metaAccessToken;
        this.accessToken = token || process.env.FB_PAGE_ACCESS_TOKEN;
        this.apiVersion = apiVersion;
    }

    /**
     * Contract implementation
     */
    capabilities() {
        return {
            platform: 'messenger',
            audio: false,
            templates: false,
            buttons: true
        };
    }

    /**
     * Envía un mensaje a un usuario a través de Messenger
     */
    async sendMessage(recipientId, text) {
        if (!this.accessToken) throw new Error('Missing FB Page Access Token');
        try {
            const url = `https://graph.facebook.com/${this.apiVersion}/me/messages?access_token=${this.accessToken}`;
            const data = {
                recipient: { id: recipientId },
                message: { text: text },
                messaging_type: "RESPONSE"
            };

            await axios.post(url, data);
            logInfo(`[FBMessenger] Mensaje enviado a ${recipientId}`);
        } catch (error) {
            logError(`[FBMessenger] Error enviando mensaje a ${recipientId}`, error.response?.data || error.message);
        }
    }

    /**
     * Envía un archivo (ej. PDF de cotización) como adjunto real, subiendo
     * los bytes directo -- la Send API de Meta lo soporta vía
     * multipart/form-data con recipient/message como campos JSON y el
     * archivo en el campo `filedata` (no una URL hosteada).
     */
    async sendDocument(recipientId, buffer, filename = 'documento.pdf') {
        if (!this.accessToken) throw new Error('Missing FB Page Access Token');
        try {
            const url = `https://graph.facebook.com/${this.apiVersion}/me/messages?access_token=${this.accessToken}`;
            const form = new FormData();
            form.append('recipient', JSON.stringify({ id: recipientId }));
            form.append('message', JSON.stringify({ attachment: { type: 'file', payload: { is_reusable: false } } }));
            form.append('filedata', new Blob([buffer], { type: 'application/pdf' }), filename);

            await axios.post(url, form);
            logInfo(`[FBMessenger] Documento enviado a ${recipientId}`);
        } catch (error) {
            logError(`[FBMessenger] Error enviando documento a ${recipientId}`, error.response?.data || error.message);
            throw error;
        }
    }
}

module.exports = FacebookMessengerAPI;

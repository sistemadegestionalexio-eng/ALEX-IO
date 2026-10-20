/**
 * goHighLevelServiceV2.js
 * Integración con GoHighLevel CRM (API v2, OAuth 2.0 / LeadConnector).
 * Reemplaza la key estática de v1 por tokens por-ubicación con refresh.
 */

const axios = require('axios');

const GHL_BASE_URL = 'https://services.leadconnectorhq.com';
const TOKEN_URL     = `${GHL_BASE_URL}/oauth/token`;
const API_VERSION   = '2021-07-28';
const TIMEOUT_MS    = 10_000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutos

class GoHighLevelServiceV2 {

    static getGhlClientId() {
        return process.env.GHL_CLIENT_ID || '';
    }

    static getGhlClientSecret() {
        return process.env.GHL_CLIENT_SECRET || '';
    }

    /**
     * Refreshes the access token if it's within 5 minutes of expiring (or already expired).
     * Returns the SAME credentials object if no refresh was needed, or a NEW one with
     * updated tokens if it refreshed — the caller is responsible for re-persisting it.
     */
    static async refreshAccessTokenIfNeeded(credentials) {
        if (!credentials?.ghlRefreshToken) return credentials;

        const expiresAt = Number(credentials.ghlTokenExpiresAt) || 0;
        if (expiresAt - Date.now() > REFRESH_BUFFER_MS) {
            return credentials; // still valid
        }

        const clientId = this.getGhlClientId();
        const clientSecret = this.getGhlClientSecret();
        if (!clientId || !clientSecret) {
            console.error('[GHL v2] No se puede refrescar el token: falta GHL_CLIENT_ID/GHL_CLIENT_SECRET');
            return credentials;
        }

        try {
            const res = await axios.post(TOKEN_URL, new URLSearchParams({
                client_id:     clientId,
                client_secret: clientSecret,
                grant_type:    'refresh_token',
                refresh_token: credentials.ghlRefreshToken,
                user_type:     'Location'
            }), {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: TIMEOUT_MS
            });

            const { access_token, refresh_token, expires_in, locationId } = res.data;
            if (!access_token) return credentials;

            return {
                ...credentials,
                ghlAccessToken:    access_token,
                ghlRefreshToken:   refresh_token || credentials.ghlRefreshToken,
                ghlTokenExpiresAt: Date.now() + (Number(expires_in || 0) * 1000),
                ghlLocationId:     locationId || credentials.ghlLocationId
            };
        } catch (error) {
            console.error('❌ [GHL v2] Error al refrescar token:', error.response?.data?.message || error.message);
            return credentials;
        }
    }

    /**
     * Sync a lead contact to GoHighLevel via API v2.
     * @param {string} phone
     * @param {Object} leadData    - { name, email, temperature, summary, score }
     * @param {Object} credentials - { ghlAccessToken, ghlRefreshToken, ghlTokenExpiresAt, ghlLocationId }
     * @returns {Object|null} { contactId, credentials } (credentials may have been refreshed) or null on failure
     */
    static async syncContact(phone, leadData, credentials) {
        if (!phone || !credentials?.ghlAccessToken || !credentials?.ghlLocationId) return null;

        const freshCredentials = await this.refreshAccessTokenIfNeeded(credentials);
        const headers = {
            'Authorization': `Bearer ${freshCredentials.ghlAccessToken}`,
            'Content-Type':  'application/json',
            'Version':        API_VERSION
        };

        try {
            const payload = {
                locationId: freshCredentials.ghlLocationId,
                phone,
                tags:   [leadData.temperature || 'COLD', 'ALEX-IO'],
                source: 'ALEX IO WhatsApp Bot'
            };

            if (leadData.name && leadData.name.toLowerCase() !== 'desconocido') {
                const parts = leadData.name.trim().split(' ');
                payload.firstName = parts[0];
                if (parts.length > 1) payload.lastName = parts.slice(1).join(' ');
            }

            if (leadData.email && leadData.email.includes('@')) {
                payload.email = leadData.email;
            }

            const res = await axios.post(`${GHL_BASE_URL}/contacts/upsert`, payload, {
                headers,
                timeout: TIMEOUT_MS
            });

            const contactId = res.data?.contact?.id;
            console.log(`✅ [GHL v2] Contacto sincronizado (ID: ${contactId}, Temp: ${leadData.temperature})`);

            if (contactId && leadData.summary) {
                await this.addNote(contactId, leadData.summary, leadData.score, freshCredentials).catch(e =>
                    console.warn('[GHL v2] No se pudo agregar la nota:', e.message)
                );
            }

            // 21 octubre 2026: v1 (goHighLevelService.js) ya crea una
            // oportunidad en el pipeline configurado cuando el lead es HOT
            // -- v2 nunca lo tuvo (pendiente desde la sección 56 de
            // CLAUDE.md). Mismo criterio: solo corre si el tenant configuró
            // GHL_PIPELINE_ID, nunca bloquea el sync del contacto si falla.
            if (contactId && leadData.temperature === 'HOT') {
                await this.createOpportunity(contactId, leadData, freshCredentials).catch(e =>
                    console.warn('[GHL v2] No se pudo crear la oportunidad:', e.message)
                );
            }

            return { contactId, credentials: freshCredentials };
        } catch (error) {
            console.error('❌ [GHL v2 Error]:', error.response?.data?.message || error.message);
            return null;
        }
    }

    static async addNote(contactId, summary, score, credentials) {
        const headers = {
            'Authorization': `Bearer ${credentials.ghlAccessToken}`,
            'Content-Type':  'application/json',
            'Version':        API_VERSION
        };

        await axios.post(`${GHL_BASE_URL}/contacts/${contactId}/notes`, {
            body: `🤖 ALEX IO Bot — Resumen de Conversación\n\n${summary}\n\n[Lead Score: ${score || 0}/100]`
        }, {
            headers,
            timeout: TIMEOUT_MS
        });
    }

    /**
     * Crea una oportunidad en el pipeline configurado, mismo disparador que
     * v1 (lead HOT). Reusa `GHL_PIPELINE_ID` -- misma variable que ya usa
     * goHighLevelService.js (v1), no se inventa una segunda.
     *
     * ⚠️ Forma del payload (`name`/`pipelineId`/`locationId`/`contactId`/
     * `status`/`monetaryValue`/`source`) tomada de la documentación pública
     * de la API v2/LeadConnector de Opportunities -- NO verificada contra
     * una cuenta real de GHL (sin credenciales reales en este entorno,
     * mismo tipo de limitación ya documentada para otros conectores en
     * CLAUDE.md). Confirmar el shape exacto contra la primera llamada real
     * antes de depender de esto en producción.
     */
    static async createOpportunity(contactId, leadData, credentials) {
        const pipelineId = process.env.GHL_PIPELINE_ID;
        if (!pipelineId || !credentials?.ghlLocationId) return;

        const headers = {
            'Authorization': `Bearer ${credentials.ghlAccessToken}`,
            'Content-Type':  'application/json',
            'Version':        API_VERSION
        };

        await axios.post(`${GHL_BASE_URL}/opportunities/`, {
            pipelineId,
            locationId:    credentials.ghlLocationId,
            name:          `Lead WhatsApp - ${leadData.name || 'Anónimo'}`,
            contactId,
            status:        'open',
            monetaryValue: 0,
            source:        'ALEX IO WhatsApp'
        }, {
            headers,
            timeout: TIMEOUT_MS
        });
    }
}

module.exports = GoHighLevelServiceV2;

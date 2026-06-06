/**
 * goHighLevelService.js
 * Integración con GoHighLevel CRM (GHL API v1)
 * Sincroniza contactos y notas desde conversaciones de WhatsApp.
 */

const axios = require('axios');

const GHL_BASE_URL = 'https://rest.gohighlevel.com/v1';
const TIMEOUT_MS   = 10_000;

class GoHighLevelService {

    /**
     * Sync a lead contact to GoHighLevel.
     * @param {string} phone
     * @param {Object} leadData - { name, email, temperature, summary, score }
     * @param {string} apiKey   - GHL API key from tenant config
     */
    static async syncContact(phone, leadData, apiKey) {
        if (!apiKey || !phone) return null;

        const headers = {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type':  'application/json',
            'Version':        '2021-07-28'
        };

        try {
            // 1. Search for existing contact by phone
            let contactId = await this.searchContactByPhone(phone, headers);

            const contactPayload = {
                phone,
                tags:   [leadData.temperature || 'COLD', 'ALEX-IO'],
                source: 'ALEX IO WhatsApp Bot'
            };

            // Split name if provided
            if (leadData.name && leadData.name.toLowerCase() !== 'desconocido') {
                const parts = leadData.name.trim().split(' ');
                contactPayload.firstName = parts[0];
                if (parts.length > 1) contactPayload.lastName = parts.slice(1).join(' ');
            }

            if (leadData.email && leadData.email.includes('@')) {
                contactPayload.email = leadData.email;
            }

            // Map temperature to GHL pipeline stage
            contactPayload.customField = [
                { id: 'lead_temperature', value: leadData.temperature || 'COLD' },
                { id: 'lead_score',       value: String(leadData.score || 0) }
            ];

            if (!contactId) {
                contactId = await this.createContact(contactPayload, headers);
                console.log(`✅ [GHL] Nuevo contacto creado (ID: ${contactId}, Temp: ${leadData.temperature})`);
            } else {
                await this.updateContact(contactId, contactPayload, headers);
                console.log(`🔄 [GHL] Contacto actualizado (ID: ${contactId}, Temp: ${leadData.temperature})`);
            }

            // 2. Add note with conversation summary
            if (contactId && leadData.summary) {
                await this.addNote(contactId, leadData.summary, leadData.score, headers);
                console.log(`📝 [GHL] Nota agregada al contacto ${contactId}`);
            }

            // 3. Add to pipeline opportunity if HOT
            if (contactId && leadData.temperature === 'HOT') {
                await this.createOpportunity(contactId, leadData, headers).catch(e =>
                    console.warn('[GHL] Could not create opportunity:', e.message)
                );
            }

            return contactId;

        } catch (error) {
            console.error('❌ [GHL Error]:', error.response?.data?.message || error.message);
            return null;
        }
    }

    static async searchContactByPhone(phone, headers) {
        try {
            const res = await axios.get(`${GHL_BASE_URL}/contacts/search`, {
                headers,
                params: { query: phone },
                timeout: TIMEOUT_MS
            });
            const contacts = res.data?.contacts || [];
            if (contacts.length > 0) return contacts[0].id;
            return null;
        } catch {
            return null;
        }
    }

    static async createContact(payload, headers) {
        const res = await axios.post(`${GHL_BASE_URL}/contacts/`, payload, {
            headers,
            timeout: TIMEOUT_MS
        });
        return res.data?.contact?.id;
    }

    static async updateContact(contactId, payload, headers) {
        await axios.put(`${GHL_BASE_URL}/contacts/${contactId}`, payload, {
            headers,
            timeout: TIMEOUT_MS
        });
    }

    static async addNote(contactId, summary, score, headers) {
        await axios.post(`${GHL_BASE_URL}/contacts/${contactId}/notes/`, {
            userId:   contactId,
            body:     `🤖 ALEX IO Bot — Resumen de Conversación\n\n${summary}\n\n[Lead Score: ${score || 0}/100]`
        }, {
            headers,
            timeout: TIMEOUT_MS
        });
    }

    static async createOpportunity(contactId, leadData, headers) {
        // Requires pipelineId to be configured — skips gracefully if not set
        const pipelineId = process.env.GHL_PIPELINE_ID;
        if (!pipelineId) return;

        await axios.post(`${GHL_BASE_URL}/pipelines/${pipelineId}/opportunities/`, {
            title:      `Lead WhatsApp - ${leadData.name || 'Anónimo'}`,
            contactId,
            status:     'open',
            monetaryValue: 0,
            source:     'ALEX IO WhatsApp'
        }, {
            headers,
            timeout: TIMEOUT_MS
        });
    }
}

module.exports = GoHighLevelService;

const axios = require('axios');

const TIMEOUT_MS  = 10_000;
const HS_BASE_URL = 'https://api.hubapi.com';

/**
 * Servicio Integrador para HubSpot CRM (API v3)
 */

class HubspotService {
    static headers(token) {
        return {
            'Authorization': `Bearer ${token}`,
            'Content-Type':  'application/json'
        };
    }
    /**
     * Sincroniza un contacto y registra una nota basados en el análisis de la IA.
     * @param {string} phone Teléfono de WhatsApp (Ej: 5215555555555)
     * @param {Object} leadData { name, email, temperature, summary } (temperature: COLD, WARM, HOT)
     * @param {string} token Private App Token de HubSpot
     */
    static async syncContact(phone, leadData, token) {
        if (!token) return null;
        if (!phone) return null;

        try {
            // 1. Buscar si el contacto ya existe por teléfono
            let contactId = await this.searchContactByPhone(phone, token);

            // Preparar las propiedades
            const properties = {
                phone: phone,
                lifecyclestage: 'lead',
                hs_lead_status: this.mapTemperatureToLeadStatus(leadData.temperature)
            };

            if (leadData.name && leadData.name.toLowerCase() !== 'desconocido') {
                const nameParts = leadData.name.trim().split(' ');
                properties.firstname = nameParts[0];
                if (nameParts.length > 1) {
                    properties.lastname = nameParts.slice(1).join(' ');
                }
            }

            if (leadData.email && leadData.email.includes('@')) {
                properties.email = leadData.email;
            }

            if (!contactId) {
                // 2. Crear Contacto si no existe
                contactId = await this.createContact(properties, token);
                console.log(`✅ [HubSpot] Nuevo Contacto creado (ID: ${contactId}, Temp: ${leadData.temperature})`);
            } else {
                // 3. Actualizar Contacto si ya existe (Ej: subir temperatura)
                await this.updateContact(contactId, properties, token);
                console.log(`🔄 [HubSpot] Contacto actualizado (ID: ${contactId}, Temp: ${leadData.temperature})`);
            }

            // 4. Agregar Nota (Engagement) con el resumen
            if (contactId && leadData.summary) {
                await this.createNote(contactId, leadData.summary, token);
                console.log(`📝 [HubSpot] Nota agregada al contacto ${contactId}`);
            }

            return contactId;

        } catch (error) {
            console.error('❌ [HubSpot Error]:', error.response?.data?.message || error.message);
            return null;
        }
    }

    static async searchContactByPhone(phone, token) {
        try {
            const res = await axios.post(`${HS_BASE_URL}/crm/v3/objects/contacts/search`, {
                filterGroups: [{ filters: [{ propertyName: 'phone', operator: 'EQ', value: phone }] }]
            }, { headers: this.headers(token), timeout: TIMEOUT_MS });

            if (res.data.total > 0) return res.data.results[0].id;
            return null;
        } catch {
            return null;
        }
    }

    static async createContact(properties, token) {
        const res = await axios.post(`${HS_BASE_URL}/crm/v3/objects/contacts`,
            { properties },
            { headers: this.headers(token), timeout: TIMEOUT_MS }
        );
        return res.data.id;
    }

    static async updateContact(contactId, properties, token) {
        await axios.patch(`${HS_BASE_URL}/crm/v3/objects/contacts/${contactId}`,
            { properties },
            { headers: this.headers(token), timeout: TIMEOUT_MS }
        );
    }

    static async createNote(contactId, summary, token) {
        await axios.post(`${HS_BASE_URL}/crm/v3/objects/notes`, {
            properties: {
                hs_timestamp: new Date().toISOString(),
                hs_note_body: `🤖 **Resumen de Conversación (IA Bot):**\n\n${summary}`
            },
            associations: [{
                to: { id: contactId },
                types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }]
            }]
        }, { headers: this.headers(token), timeout: TIMEOUT_MS });
    }

    static mapTemperatureToLeadStatus(temperature) {
        const t = (temperature || '').toUpperCase();
        if (t === 'HOT') return 'IN_PROGRESS'; // HubSpot standard: En progreso / Open Deal
        if (t === 'WARM') return 'OPEN';
        return 'NEW'; // COLD
    }
}

module.exports = HubspotService;

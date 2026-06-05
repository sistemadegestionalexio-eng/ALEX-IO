const axios = require('axios');

class MetaCloudAdapter {
    static async sendTextMessage(phoneNumberId, recipientPhone, text, accessToken) {
        try {
            const url = `https://graph.facebook.com/v18.0/${phoneNumberId}/messages`;
            const payload = {
                messaging_product: "whatsapp",
                recipient_type: "individual",
                to: recipientPhone,
                type: "text",
                text: { preview_url: true, body: text }
            };

            const response = await axios.post(url, payload, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            });
            return response.data;
        } catch (error) {
            console.error('Meta Cloud Adapter Error (Text):', error.response?.data || error.message);
            throw error;
        }
    }

    static async sendTemplateMessage(phoneNumberId, recipientPhone, templateName, language, components, accessToken) {
        try {
            const url = `https://graph.facebook.com/v18.0/${phoneNumberId}/messages`;
            const payload = {
                messaging_product: "whatsapp",
                to: recipientPhone,
                type: "template",
                template: {
                    name: templateName,
                    language: { code: language },
                    components: components || []
                }
            };

            const response = await axios.post(url, payload, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            });
            return response.data;
        } catch (error) {
            console.error('Meta Cloud Adapter Error (Template):', error.response?.data || error.message);
            throw error;
        }
    }

    static async markAsRead(phoneNumberId, messageId, accessToken) {
        try {
            const url = `https://graph.facebook.com/v18.0/${phoneNumberId}/messages`;
            const payload = {
                messaging_product: "whatsapp",
                status: "read",
                message_id: messageId
            };

            await axios.post(url, payload, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            });
        } catch (error) {
            console.error('Meta Cloud Adapter Error (ReadReceipt):', error.response?.data || error.message);
        }
    }
}

module.exports = MetaCloudAdapter;

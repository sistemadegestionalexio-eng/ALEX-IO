const axios = require('axios');

class InstagramAdapter {
    static async sendTextMessage(instagramAccountId, recipientId, text, accessToken) {
        try {
            const url = `https://graph.facebook.com/v18.0/${instagramAccountId}/messages`;
            const payload = {
                recipient: { id: recipientId },
                message: { text: text }
            };

            const response = await axios.post(url, payload, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            });
            return response.data;
        } catch (error) {
            console.error('Instagram Adapter Error (Text):', error.response?.data || error.message);
            // Handle 24-hour window error (Code: 10, Subcode: 2018278)
            if (error.response?.data?.error?.code === 10) {
                console.warn('⚠️ IG 24-hour window exceeded.');
                throw new Error('IG_OUTSIDE_24H_WINDOW');
            }
            throw error;
        }
    }

    static async getUserProfile(userId, accessToken) {
        try {
            const url = `https://graph.facebook.com/v18.0/${userId}?fields=name,profile_pic`;
            const response = await axios.get(url, {
                headers: { 'Authorization': `Bearer ${accessToken}` }
            });
            return response.data;
        } catch (error) {
            console.error('Instagram Adapter Error (Profile):', error.response?.data || error.message);
            return null;
        }
    }
}

module.exports = InstagramAdapter;

const axios = require('axios');

class CloudflareSslService {
    constructor() {
        this.apiToken = process.env.CLOUDFLARE_API_TOKEN;
        this.zoneId = process.env.CLOUDFLARE_ZONE_ID;
        this.baseUrl = `https://api.cloudflare.com/client/v4/zones/${this.zoneId}/custom_hostnames`;
    }

    /**
     * Adds a custom hostname to Cloudflare SaaS Zone for SSL auto-issuance.
     * @param {string} hostname - The reseller's domain (e.g. app.myreseller.com)
     */
    async addCustomHostname(hostname) {
        if (!this.apiToken || !this.zoneId) {
            console.warn('[Cloudflare] Service not fully configured. Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ZONE_ID.');
            return { id: 'mock_cf_hostname_id', status: 'pending' };
        }

        try {
            const res = await axios.post(this.baseUrl, {
                hostname: hostname.trim().toLowerCase(),
                ssl: { method: 'http', type: 'dv' }
            }, {
                headers: {
                    Authorization: `Bearer ${this.apiToken}`,
                    'Content-Type': 'application/json'
                }
            });

            if (!res.data.success) {
                throw new Error(res.data.errors.map(e => e.message).join(', '));
            }

            return res.data.result;
        } catch (err) {
            console.error(`[Cloudflare] Error adding hostname ${hostname}:`, err.response?.data || err.message);
            throw err;
        }
    }

    /**
     * Retrieves status details of an active custom hostname.
     */
    async getHostnameStatus(hostnameId) {
        if (!this.apiToken || !this.zoneId || hostnameId === 'mock_cf_hostname_id') {
            return { status: 'active', ssl: { status: 'active' } };
        }

        try {
            const res = await axios.get(`${this.baseUrl}/${hostnameId}`, {
                headers: { Authorization: `Bearer ${this.apiToken}` }
            });
            return res.data.result;
        } catch (err) {
            console.error(`[Cloudflare] Error fetching hostname status ${hostnameId}:`, err.response?.data || err.message);
            throw err;
        }
    }
}

module.exports = CloudflareSslService;

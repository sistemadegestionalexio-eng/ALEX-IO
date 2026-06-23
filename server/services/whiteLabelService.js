const { supabase } = require('./supabaseClient');

/**
 * Resolves the partner white-label branding for a tenant.
 * @param {string} tenantId
 * @returns {Promise<Object|null>}
 */
async function getPartnerBranding(tenantId) {
    if (!tenantId || !supabase) return null;

    try {
        const { data: userData, error: userErr } = await supabase
            .from('users')
            .select('managed_by_partner_id')
            .eq('id', tenantId)
            .maybeSingle();

        if (userErr) throw userErr;

        if (userData && userData.managed_by_partner_id) {
            const { data: partner, error: partnerErr } = await supabase
                .from('partners')
                .select('is_white_label, company_name, white_label_brand_name, white_label_logo_url, logo_url, white_label_primary_color, white_label_brand_color, brand_color, white_label_secondary_color, custom_domain, white_label_support_email')
                .eq('id', userData.managed_by_partner_id)
                .maybeSingle();

            if (partnerErr) throw partnerErr;

            if (partner && partner.is_white_label) {
                const name = partner.white_label_brand_name || partner.company_name;
                const logo = partner.white_label_logo_url || partner.logo_url;
                const primaryColor = partner.white_label_primary_color || partner.white_label_brand_color || partner.brand_color || '#3B82F6';
                const secondaryColor = partner.white_label_secondary_color || '#1E293B';
                const supportEmail = partner.white_label_support_email || '';

                return {
                    name,
                    logo_url: logo,
                    primary_color: primaryColor,
                    secondary_color: secondaryColor,
                    support_email: supportEmail,
                    custom_domain: partner.custom_domain
                };
            }
        }
    } catch (err) {
        console.warn(`[Branding] Failed to fetch partner branding for tenant ${tenantId}:`, err.message);
    }

    return null;
}

module.exports = {
    getPartnerBranding
};

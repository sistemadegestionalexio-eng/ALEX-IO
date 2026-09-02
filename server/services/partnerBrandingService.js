'use strict';
/**
 * server/services/partnerBrandingService.js
 *
 * Helper único para actualizar la marca/dominio de un partner White Label.
 * Extraído el 1 sep 2026 (informe Partners/White Label): `POST /api/partners/white-label-config`
 * (routes/partners.js) y `POST /api/agency/settings` (routes/agencyRoutes.js)
 * actualizaban las mismas columnas de `partners` con lógica casi idéntica,
 * pero solo el primero disparaba el aprovisionamiento real de SSL vía
 * Cloudflare -- un partner `type='agency'` que cargaba su propio dominio
 * por el segundo camino se quedaba sin certificado, en silencio. Ahora
 * ambos llaman a este mismo helper.
 *
 * Actualiza SOLO los campos que vengan definidos (partial update real,
 * no pisa con null lo que no se mandó) -- sincroniza siempre las columnas
 * canónicas `white_label_*` junto con sus equivalentes legacy
 * (`logo_url`/`brand_color`), mismo criterio de retrocompatibilidad ya
 * usado en el resto del módulo (ver normalizePartnerBranding en
 * routes/superadmin.js).
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const CloudflareSslService = require('./cloudflareSslService');

const db = () => supabaseAdmin || supabase;
const cloudflareSsl = new CloudflareSslService();

function normalizeDomain(domain) {
    if (!domain || typeof domain !== 'string') return null;
    let clean = domain.trim().toLowerCase();
    clean = clean.replace(/^(https?:\/\/)?(www\.)?/, '');
    clean = clean.split('/')[0];
    return clean || null;
}

/**
 * @param {string} partnerId
 * @param {Object} fields - brand_name, logo_url, primary_color, brand_color,
 *   secondary_color, custom_domain, support_email. Cualquiera puede omitirse.
 * @returns {Promise<Object>} la fila real de `partners` ya actualizada.
 */
async function updatePartnerBranding(partnerId, fields = {}) {
    const { brand_name, logo_url, primary_color, brand_color, secondary_color, custom_domain, support_email } = fields;
    const effectivePrimaryColor = primary_color !== undefined ? primary_color : brand_color;

    const updatePayload = { updated_at: new Date().toISOString() };
    if (brand_name !== undefined) updatePayload.white_label_brand_name = brand_name;
    if (logo_url !== undefined) {
        updatePayload.white_label_logo_url = logo_url;
        updatePayload.logo_url = logo_url; // legacy sync
    }
    if (effectivePrimaryColor !== undefined) {
        updatePayload.white_label_brand_color = effectivePrimaryColor;
        updatePayload.white_label_primary_color = effectivePrimaryColor;
        updatePayload.brand_color = effectivePrimaryColor; // legacy sync
    }
    if (secondary_color !== undefined) updatePayload.white_label_secondary_color = secondary_color;
    if (support_email !== undefined) updatePayload.white_label_support_email = support_email;

    let cleanDomain;
    if (custom_domain !== undefined) {
        cleanDomain = normalizeDomain(custom_domain);
        updatePayload.custom_domain = cleanDomain;
    }

    const { data, error } = await db()
        .from('partners')
        .update(updatePayload)
        .eq('id', partnerId)
        .select()
        .single();

    if (error) throw error;

    if (cleanDomain) {
        try {
            const hostname = await cloudflareSsl.addCustomHostname(cleanDomain);
            console.log(`[Cloudflare] SSL provisioned for custom domain ${cleanDomain} (id: ${hostname.id})`);
        } catch (cfErr) {
            console.warn(`[Cloudflare] SSL auto-provisioning warning for ${cleanDomain}:`, cfErr.message);
        }
    }

    return data;
}

module.exports = { updatePartnerBranding, normalizeDomain };

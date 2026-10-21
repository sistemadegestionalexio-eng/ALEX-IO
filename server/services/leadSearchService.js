/**
 * server/services/leadSearchService.js
 *
 * Buscador de Leads -- 2 modos, 2 proveedores distintos, pensados para
 * cosas distintas (ver CLAUDE.md, conversación del 21 octubre 2026):
 *
 * - "maps" -- Google Places API (New), oficial, cero riesgo legal. Trae
 *   negocios reales (nombre, teléfono con código de país, sitio web,
 *   dirección). Es el único modo incluido en la prueba gratis, porque al
 *   ser la API oficial de Google no hay ninguna ambigüedad de Términos de
 *   Servicio que escalar si lo usan muchos tenants a la vez.
 * - "linkedin" -- Apify (actor de terceros, API NO oficial de LinkedIn).
 *   Trae perfiles profesionales por cargo/industria, pero LinkedIn NUNCA
 *   expone el teléfono en una búsqueda pública -- solo nombre, cargo,
 *   empresa, y a veces un email de trabajo. Como el import de leads de
 *   ALEX IO (`POST /leads/bulk`) exige teléfono, estos resultados NO se
 *   pueden mandar a una campaña de WhatsApp directo -- se devuelven igual
 *   (puede servir para otro canal a futuro), pero marcados sin teléfono
 *   para que el frontend deshabilite el import en esos casos. Por el
 *   riesgo real de ToS (ver CLAUDE.md), este modo nunca entra en la
 *   prueba gratis -- solo con créditos ya comprados.
 *
 * Cuota: 50 leads gratis DE POR VIDA por tenant (no mensual), después se
 * descuentan de `users.campaign_credits_balance` -- la MISMA moneda que
 * ya usan las campañas de Growth (1 crédito = 1 lead encontrado acá, o 1
 * mensaje de campaña allá) -- no se inventa una billetera nueva.
 */
const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');

const db = () => supabaseAdmin || supabase;

const FREE_LEAD_LIFETIME_CAP = 50;
const MAX_RESULTS_PER_SEARCH = 20;

/**
 * Googlea vía Places API (New) -- Text Search. Requiere
 * GOOGLE_PLACES_API_KEY (propia de ALEX IO, no del tenant -- se factura
 * centralizado). Pide `internationalPhoneNumber` explícito (no
 * `nationalPhoneNumber`) para que el teléfono ya venga con código de
 * país -- si no, el import de leads lo guarda mal (sin código de país,
 * el remote_jid de WhatsApp queda inválido).
 */
async function searchGoogleMaps({ query, location, maxResults = MAX_RESULTS_PER_SEARCH }) {
    const apiKey = (process.env.GOOGLE_PLACES_API_KEY || '').trim();
    if (!apiKey) {
        throw new Error('GOOGLE_PLACES_API_KEY no configurada -- el buscador de negocios locales está apagado');
    }

    const textQuery = location ? `${query} en ${location}` : query;
    const res = await axios.post(
        'https://places.googleapis.com/v1/places:searchText',
        { textQuery, maxResultCount: Math.min(Math.max(1, maxResults), 20) },
        {
            headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': 'places.displayName,places.internationalPhoneNumber,places.websiteUri,places.formattedAddress'
            },
            timeout: 15000
        }
    );

    const places = res.data?.places || [];
    return places
        .map((p) => ({
            name: p.displayName?.text || 'Negocio sin nombre',
            phone: p.internationalPhoneNumber || null,
            website: p.websiteUri || null,
            address: p.formattedAddress || null,
            source: 'google_maps'
        }))
        .filter((p) => p.phone); // sin teléfono no sirve para una campaña de WhatsApp
}

/**
 * Busca perfiles profesionales vía un actor de Apify (API no oficial de
 * LinkedIn -- ver el aviso legal arriba y en CLAUDE.md). Requiere
 * APIFY_API_TOKEN. El actor por default es `reapx~linkedin-lead-scraper`
 * (configurable vía APIFY_LINKEDIN_ACTOR_ID si se cambia de proveedor).
 */
async function searchLinkedinProfiles({ query, maxResults = MAX_RESULTS_PER_SEARCH }) {
    const token = (process.env.APIFY_API_TOKEN || '').trim();
    if (!token) {
        throw new Error('APIFY_API_TOKEN no configurada -- el buscador de perfiles profesionales está apagado');
    }

    const actorId = process.env.APIFY_LINKEDIN_ACTOR_ID || 'reapx~linkedin-lead-scraper';
    const res = await axios.post(
        `https://api.apify.com/v2/acts/${actorId}/run-sync-get-dataset-items`,
        { startUrls: [query], maxItems: Math.min(Math.max(1, maxResults), 20), findWorkEmail: true },
        { params: { token }, timeout: 60000 }
    );

    const items = Array.isArray(res.data) ? res.data : [];
    return items.map((it) => ({
        name: it.fullName || it.name || 'Perfil sin nombre',
        phone: null, // LinkedIn nunca expone el teléfono en búsqueda pública
        website: it.profileUrl || it.username || null,
        address: it.location || it.currentCompany || null,
        email: it.workEmail || it.companyEmail || null,
        source: 'linkedin'
    }));
}

/**
 * Decide cuántos de los `count` leads que se quieren traer se pueden
 * pagar de verdad -- primero con la cuota gratis de por vida (50), y lo
 * que sobra con `users.campaign_credits_balance`. Descuenta en el mismo
 * movimiento (no es solo un chequeo de lectura) -- si se llama dos veces
 * para la misma búsqueda, consume dos veces; el caller solo debe llamarla
 * una vez por búsqueda real.
 */
async function consumeLeadSearchQuota(tenantId, count) {
    if (count <= 0) return { allowed: 0, freeUsed: 0, paidUsed: 0, freeLeadsRemaining: 0, creditsBalance: 0 };

    const { data: bs } = await db()
        .from('business_settings')
        .select('lead_search_free_leads_used')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const freeUsedSoFar = bs?.lead_search_free_leads_used || 0;
    const freeRemaining = Math.max(0, FREE_LEAD_LIFETIME_CAP - freeUsedSoFar);

    const { data: user } = await db()
        .from('users')
        .select('campaign_credits_balance')
        .eq('id', tenantId)
        .maybeSingle();
    const creditsBalance = user?.campaign_credits_balance || 0;

    const freeUsed = Math.min(count, freeRemaining);
    const stillNeeded = count - freeUsed;
    const paidUsed = Math.min(stillNeeded, creditsBalance);
    const allowed = freeUsed + paidUsed;

    if (freeUsed > 0) {
        await db()
            .from('business_settings')
            .upsert({ tenant_id: tenantId, lead_search_free_leads_used: freeUsedSoFar + freeUsed }, { onConflict: 'tenant_id' });
    }
    if (paidUsed > 0) {
        await db().from('users').update({ campaign_credits_balance: creditsBalance - paidUsed }).eq('id', tenantId);
    }

    return {
        allowed,
        freeUsed,
        paidUsed,
        freeLeadsRemaining: freeRemaining - freeUsed,
        creditsBalance: creditsBalance - paidUsed
    };
}

/** Estado real de cuota -- sin consumir nada, para el panel GET /status. */
async function getLeadSearchStatus(tenantId) {
    const { data: bs } = await db()
        .from('business_settings')
        .select('lead_search_free_leads_used')
        .eq('tenant_id', tenantId)
        .maybeSingle();
    const freeUsed = bs?.lead_search_free_leads_used || 0;

    const { data: user } = await db().from('users').select('campaign_credits_balance').eq('id', tenantId).maybeSingle();

    return {
        freeLeadsUsed: freeUsed,
        freeLeadsRemaining: Math.max(0, FREE_LEAD_LIFETIME_CAP - freeUsed),
        freeLeadsLifetimeCap: FREE_LEAD_LIFETIME_CAP,
        creditsBalance: user?.campaign_credits_balance || 0
    };
}

module.exports = {
    FREE_LEAD_LIFETIME_CAP,
    MAX_RESULTS_PER_SEARCH,
    searchGoogleMaps,
    searchLinkedinProfiles,
    consumeLeadSearchQuota,
    getLeadSearchStatus
};

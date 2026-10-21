/**
 * server/utils/leadSearchGate.js
 *
 * Decisión de negocio (21 octubre 2026): el Buscador de Leads (negocios
 * locales vía Google Places API, perfiles profesionales vía Apify) es una
 * feature de nivel de PLAN -- PRO/ENTERPRISE la ven, FREE/STARTER no --
 * no un addon aparte que haya que comprar/activar a mano (a diferencia
 * del Agente de Seguimiento/Dialer/Voz). Mismo criterio de escalera que
 * `planChannelGate.js`/`planBotLimit.js`: fail-closed para un plan
 * desconocido o en otro casing.
 *
 * El uso en sí (cuántos leads podés traer) no depende de este gate --
 * eso lo maneja `leadSearchService.js` con los 50 leads gratis de por
 * vida + créditos (misma moneda que las campañas de Growth,
 * `users.campaign_credits_balance`).
 */

const LEAD_SEARCH_ALLOWED_PLANS = new Set(['PRO', 'ENTERPRISE']);

function isLeadSearchAllowedForPlan(plan) {
    const p = String(plan || 'FREE').toUpperCase();
    return LEAD_SEARCH_ALLOWED_PLANS.has(p);
}

module.exports = { isLeadSearchAllowedForPlan, LEAD_SEARCH_ALLOWED_PLANS };

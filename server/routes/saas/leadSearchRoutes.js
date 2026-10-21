/**
 * server/routes/saas/leadSearchRoutes.js
 *
 * Buscador de Leads -- feature de plan (PRO/ENTERPRISE, ver
 * utils/leadSearchGate.js), con 50 leads gratis de por vida y después
 * créditos (misma moneda que las campañas de Growth). Ver
 * services/leadSearchService.js para el detalle real de cada modo y la
 * lógica de cuota.
 */
const express = require('express');
const router = express.Router();
const { supabase, supabaseAdmin } = require('../../services/supabaseClient');
const { resolveTenantPlan } = require('../../utils/planResolver');
const { isLeadSearchAllowedForPlan } = require('../../utils/leadSearchGate');
const {
    MAX_RESULTS_PER_SEARCH,
    searchGoogleMaps,
    searchLinkedinProfiles,
    consumeLeadSearchQuota,
    getLeadSearchStatus
} = require('../../services/leadSearchService');

const db = () => supabaseAdmin || supabase;
const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, fallback = 'Error interno') => (isProd ? fallback : (e?.message || fallback));

const LOCKED_MESSAGE = 'El Buscador de Leads está disponible en los planes Pro y Enterprise.';

async function getRealPlan(req) {
    if (req.tenant?.role === 'SUPERADMIN') return 'ENTERPRISE';
    return resolveTenantPlan(db(), req.tenant.id, false);
}

// GET /api/saas/lead-search/status
router.get('/status', async (req, res) => {
    try {
        const plan = await getRealPlan(req);
        const allowedByPlan = isLeadSearchAllowedForPlan(plan);
        const quota = await getLeadSearchStatus(req.tenant.id);
        res.json({ allowedByPlan, plan, maxResultsPerSearch: MAX_RESULTS_PER_SEARCH, ...quota });
    } catch (e) {
        res.status(500).json({ error: safeMsg(e) });
    }
});

// POST /api/saas/lead-search/search { mode: 'maps'|'linkedin', query, location?, maxResults? }
router.post('/search', async (req, res) => {
    try {
        const plan = await getRealPlan(req);
        if (!isLeadSearchAllowedForPlan(plan)) {
            return res.status(403).json({ error: LOCKED_MESSAGE, code: 'INSUFFICIENT_PLAN' });
        }

        const { mode, query, location } = req.body || {};
        if (!['maps', 'linkedin'].includes(mode)) {
            return res.status(400).json({ error: "mode debe ser 'maps' o 'linkedin'" });
        }
        const cleanQuery = String(query || '').trim().slice(0, 200);
        if (!cleanQuery) {
            return res.status(400).json({ error: 'query es requerido (ej. "dentista", "gerente de RRHH")' });
        }
        const maxResults = Math.min(Math.max(1, parseInt(req.body?.maxResults, 10) || MAX_RESULTS_PER_SEARCH), MAX_RESULTS_PER_SEARCH);

        let results;
        if (mode === 'maps') {
            results = await searchGoogleMaps({ query: cleanQuery, location: String(location || '').trim().slice(0, 200), maxResults });
        } else {
            results = await searchLinkedinProfiles({ query: cleanQuery, maxResults });
        }

        if (results.length === 0) {
            return res.json({ results: [], quota: await getLeadSearchStatus(req.tenant.id), truncated: false });
        }

        const quotaResult = await consumeLeadSearchQuota(req.tenant.id, results.length);
        if (quotaResult.allowed === 0) {
            return res.status(402).json({
                error: 'Sin leads gratis ni créditos disponibles. Comprá créditos para seguir buscando.',
                code: 'NO_CREDITS',
                quota: { freeLeadsRemaining: quotaResult.freeLeadsRemaining, creditsBalance: quotaResult.creditsBalance }
            });
        }

        const truncated = quotaResult.allowed < results.length;
        res.json({
            results: results.slice(0, quotaResult.allowed),
            truncated,
            quota: {
                freeLeadsUsed: quotaResult.freeUsed,
                freeLeadsRemaining: quotaResult.freeLeadsRemaining,
                creditsBalance: quotaResult.creditsBalance
            }
        });
    } catch (e) {
        // Proveedor sin configurar (GOOGLE_PLACES_API_KEY/APIFY_API_TOKEN) -- 503, no 500 (no es un bug, es config pendiente)
        const notConfigured = /no configurada/.test(e?.message || '');
        res.status(notConfigured ? 503 : 500).json({ error: safeMsg(e) });
    }
});

module.exports = router;

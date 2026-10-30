/**
 * server/services/sandalphonService.js
 *
 * Cliente delgado hacia Sandalphon (sandalphon.onrender.com) -- scraper
 * propio del dueño (Google SERP + crawler web + análisis de competencia
 * en Instagram, con un endpoint /ask que deja que una IA decida qué
 * scrapear). Es una herramienta EXTERNA, separada del producto ALEX IO --
 * se usa para la PROSPECCIÓN PROPIA del dueño (encontrar clínicas/negocios
 * a quién venderle Alexio), no una feature que los tenants vean o usen --
 * por eso vive detrás de SuperAdmin, sin plan-gating ni créditos (ver
 * routes/admin/sandalphonRoutes.js).
 *
 * API real confirmada contra el código fuente real de Sandalphon (repo
 * público github.com/vibecloudonline-gif/Sandalphon, clonado y leído
 * directo 29 oct 2026) -- no inventada:
 *   - Auth: header `x-api-key: <SANDALPHON_API_KEY>`
 *   - POST /google   -- {queries, maxPagesPerQuery, countryCode, languageCode, googleDomain}
 *   - POST /crawl    -- {startUrls, maxPages, maxDepth, useSitemaps, extractContacts} -- SIEMPRE async
 *   - POST /instagram -- {usernames, discoverQuery, discoverMaxProfiles, maxPostsPerProfile, daysBack, timeZone, brief, async}
 *   - POST /facebook  -- {pages, renderingMode, brief, async} -- agregado 29 oct 2026 (ver nota abajo)
 *   - POST /osm       -- {term, location, radiusKm, maxResults, async} -- agregado 30 oct 2026 (Fase 1 Harvey, ver nota abajo)
 *   - GET /jobs/:id  -- estado + stats del job
 *   - GET /jobs/:id/results?format=json|csv&view=profiles -- resultados
 *
 * 29 oct 2026 -- 2 cambios reales hechos en el propio código fuente de
 * Sandalphon esta sesión (clonado, no un zip aparte):
 *   1. Cascada de 2 proveedores de proxy residencial (`PROXY_URLS` +
 *      `PROXY_URLS_TIER2` en Render, vía `tieredProxyUrls` de Crawlee) --
 *      arregla el bug real confirmado hoy: el proxy único configurado
 *      (Webshare) daba `ERR_PROXY_CONNECTION_FAILED` en el 100% de los
 *      intentos, no un bloqueo de Google.
 *   2. Modo `facebook` nuevo (`POST /facebook`) -- Páginas públicas de
 *      Facebook (negocio/creador), reusando el motor `web` genérico de
 *      Sandalphon (OpenGraph + JSON-LD + selectores adaptativos) en vez
 *      de un parser propio sin probar. LinkedIn NO se agregó -- ya existe
 *      un camino funcionando vía Apify en `leadSearchService.js`
 *      (`searchLinkedinProfiles`), duplicarlo con proxies propios
 *      hubiera sido repetir la parte más cara/riesgosa sin necesidad.
 *
 * 30 oct 2026 -- Fase 1 del plan de integración de Harvey
 * (github.com/ethanplusai/harvey, MIT): modo `osm` nuevo, descubrimiento de
 * negocios vía OpenStreetMap (Nominatim + Overpass), gratis, sin proxy, sin
 * API key. Puerto del patrón real de `harvey/collectors/discover.py`'s
 * `OpenStreetMap` provider. Cobertura real confirmada MUY desigual por rubro
 * (contra taginfo.openstreetmap.org, no supuesta): dentistas ~162.000 usos
 * mundiales (funciona bien, probado en vivo: 26 dentistas reales con
 * teléfono en LA), nutricionistas solo 290 (`healthcare=nutrition_counselling`)
 * -- esperá pocos o cero resultados para ese rubro puntual, es la cobertura
 * real de OSM, no un bug. Ver `SUPPORTED_TERMS` en el propio código de
 * Sandalphon para la lista de rubros con tag real.
 *
 * Pendiente del lado del dueño: pushear estos cambios al repo real de
 * Sandalphon (no se pudo desde acá -- cuenta de GitHub distinta a la
 * de ALEX IO) y cargar `PROXY_URLS_TIER2` en Render una vez tenga un
 * 2do proveedor de proxy residencial.
 *
 * El backend de Alexio actúa como proxy autenticado -- la API key de
 * Sandalphon nunca se expone al frontend, mismo criterio que el resto de
 * las integraciones externas de este proyecto (YCloud/Zernio/Telnyx).
 */

const axios = require('axios');

function getConfig() {
    const baseUrl = (process.env.SANDALPHON_API_URL || 'https://sandalphon.onrender.com').replace(/\/+$/, '');
    const apiKey = (process.env.SANDALPHON_API_KEY || '').trim();
    return { baseUrl, apiKey };
}

function isConfigured() {
    return !!getConfig().apiKey;
}

function client() {
    const { baseUrl, apiKey } = getConfig();
    if (!apiKey) {
        const err = new Error('SANDALPHON_API_KEY no configurada en el servidor');
        err.code = 'SANDALPHON_NOT_CONFIGURED';
        throw err;
    }
    return axios.create({
        baseURL: baseUrl,
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        // 22 oct 2026: Sandalphon también corre en Render -- si estuvo
        // inactivo, el arranque en frío solo puede tardar 30-60s+, y a eso
        // se le suma el tiempo real de varias búsquedas de Google. 20s
        // (el valor original) cortaba la llamada antes de que Sandalphon
        // ni siquiera terminara de despertar -- confirmado con el error
        // real reportado por el dueño ("tardó unos minutos y dio error").
        timeout: 120000
    });
}

/** GET /health -- usado por el diagnóstico de SuperAdmin, no requiere key. */
async function checkHealth() {
    const { baseUrl } = getConfig();
    const res = await axios.get(`${baseUrl}/health`, { timeout: 8000 });
    return res.data;
}

/**
 * GET /proxy-health -- prueba real de conectividad de cada tier de proxy
 * configurado (PROXY_URLS/PROXY_URLS_TIER2), abriendo un browser real por
 * tier (29 oct 2026, ver nota completa en src/shared/proxyHealth.ts del
 * repo de Sandalphon). Puede tardar 10-25s -- timeout largo a propósito,
 * es un diagnóstico puntual, no algo que se llame seguido.
 */
async function checkProxyHealth() {
    // Sin override de timeout -- usa el default de client() (120s): hay que
    // dejar margen para el cold start de Render SUMADO a 10-20s por tier.
    const res = await client().get('/proxy-health');
    return res.data;
}

async function searchGoogle({ queries, maxPagesPerQuery = 1, countryCode, languageCode, googleDomain, async: isAsync = true, saveHtml = false }) {
    // 23 oct 2026: corrección sobre un comentario anterior de este mismo
    // archivo (22 oct) que decía que /google NO acepta "async" -- eso era
    // incorrecto, confirmado ahora SÍ contra el código fuente real
    // (src/server.ts de Sandalphon, provisto por el dueño): "/google,
    // /scrape and /instagram wait for the result... unless `async: true`"
    // -- con async:true responde 202 al instante con el mismo shape que
    // /crawl ({id, status, ...}), pollable con GET /jobs/:id igual que
    // los otros 2 flujos. El fallo real reportado por el dueño ("ni
    // busca") nunca fue este campo -- fue el timeout fijo del lado del
    // navegador (VITE_API_TIMEOUT_MS), resuelto en sandalphonRoutes.js
    // envolviendo esto en el mismo patrón async/polling.
    // 23 oct 2026: saveHtml -- campo real confirmado soportado
    // (GoogleInput.saveHtml, src/input.ts de Sandalphon) -- si viene en
    // true, cada item de GET /jobs/:id/results trae el HTML crudo real
    // que devolvió Google para esa página. Solo para diagnóstico puntual
    // (interconsulta de hoy: el job termina `succeeded` con
    // organicResults:[] sin ningún error, y las 4 LLMs consultadas
    // coinciden en que hay que ver el HTML real antes de tocar
    // detectBlock/parseSerp/proxy a ciegas) -- default false, no cambia
    // el comportamiento normal del panel.
    const res = await client().post('/google', {
        queries, maxPagesPerQuery, countryCode, languageCode, googleDomain, async: isAsync, saveHtml
    });
    return res.data;
}

async function crawlSite({ startUrls, maxPages = 50, maxDepth = 2, useSitemaps = true, extractContacts = true, webhookUrl }) {
    // /crawl es SIEMPRE async del lado de Sandalphon (nunca devuelve
    // resultados sincrónicos) -- confirmado en su propio README.
    const res = await client().post('/crawl', {
        startUrls, maxPages, maxDepth, useSitemaps, extractContacts, webhookUrl
    });
    return res.data;
}

async function analyzeInstagram({ usernames, discoverQuery, discoverMaxProfiles = 10, maxPostsPerProfile = 36, daysBack = 90, timeZone, brief, async: isAsync = true }) {
    const res = await client().post('/instagram', {
        usernames, discoverQuery, discoverMaxProfiles, maxPostsPerProfile, daysBack, timeZone, brief, async: isAsync
    });
    return res.data;
}

/** Páginas públicas de Facebook (negocio/creador) -- ver nota del header de este archivo (29 oct 2026). */
async function scrapeFacebook({ pages, renderingMode = 'auto', brief, async: isAsync = true }) {
    const res = await client().post('/facebook', { pages, renderingMode, brief, async: isAsync });
    return res.data;
}

/** Negocios vía OpenStreetMap -- gratis, sin proxy. Ver nota del header (30 oct 2026, Fase 1 Harvey). */
async function searchOsm({ term, location, radiusKm = 25, maxResults = 50, async: isAsync = true }) {
    const res = await client().post('/osm', { term, location, radiusKm, maxResults, async: isAsync });
    return res.data;
}

async function getJobStatus(jobId) {
    const res = await client().get(`/jobs/${encodeURIComponent(jobId)}`);
    return res.data;
}

async function getJobResults(jobId, { format = 'json', view } = {}) {
    const params = { format };
    if (view) params.view = view;
    const res = await client().get(`/jobs/${encodeURIComponent(jobId)}/results`, { params });
    return res.data;
}

module.exports = {
    isConfigured,
    checkHealth,
    checkProxyHealth,
    searchGoogle,
    crawlSite,
    analyzeInstagram,
    scrapeFacebook,
    searchOsm,
    getJobStatus,
    getJobResults
};

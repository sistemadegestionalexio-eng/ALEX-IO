/**
 * server/routes/admin/sandalphonRoutes.js
 *
 * Panel interno de prospección (Sandalphon) -- 22 octubre 2026, pedido
 * explícito del dueño: "es para la captación de clientes de Alexio", no
 * una feature de tenant. Montado dentro de adminRoutes.js, que ya aplica
 * authenticateTenant + requireRole('SUPERADMIN') antes de delegar acá --
 * este archivo no repite esas guards. Sin plan-gating ni créditos a
 * propósito: no es el Buscador de Leads de tenants (sección 150 del
 * historial del proyecto), es una herramienta exclusiva del dueño.
 *
 * El backend actúa como proxy autenticado -- SANDALPHON_API_KEY nunca
 * se expone al frontend. Separa 2 capacidades distintas (pedido
 * explícito del dueño, no mezclarlas en el mismo flujo):
 *   - Prospección: /sandalphon/search, /sandalphon/crawl -- leads reales
 *     con contacto, para el CRM/outreach propio.
 *   - Inteligencia de contenido: /sandalphon/instagram -- análisis de
 *     competencia, para decidir qué publicar (sección 7 de la estrategia
 *     comercial), NO leads contactables.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const sandalphonService = require('../../services/sandalphonService');

// 23 oct 2026: POST /google (Sandalphon) es síncrono de su lado -- no
// acepta "async" como /crawl -- y puede tardar más que el timeout fijo
// del navegador (confirmado real: VITE_API_TIMEOUT_MS=20000 en
// producción cortaba la espera antes de que Sandalphon terminara,
// arranque en frío incluido). Se envuelve en el mismo patrón
// async/polling que ya usan /crawl e /instagram, pero con un job store
// propio (acá, no en Sandalphon) porque Sandalphon no expone un id para
// este endpoint. En memoria, un solo proceso sirve esta ruta hoy -- si
// en el futuro se escala a varias instancias detrás de un balanceador
// real, esto necesitaría Redis (mismo criterio que el resto de los
// stores en memoria de este proyecto, ej. el rate limiter de /webchat).
const searchJobs = new Map();
const SEARCH_JOB_TTL_MS = 10 * 60 * 1000;

function pruneSearchJobs() {
    const cutoff = Date.now() - SEARCH_JOB_TTL_MS;
    for (const [id, job] of searchJobs) {
        if (job.createdAt < cutoff) searchJobs.delete(id);
    }
}

function errorResponse(res, err, fallback) {
    const status = err?.response?.status;
    const bodyDetail = err?.response?.data?.error || err?.response?.data?.message ||
        (typeof err?.response?.data === 'string' ? err.response.data.slice(0, 200) : null);
    console.error('[sandalphon]', status, bodyDetail || err?.message);
    if (err?.code === 'SANDALPHON_NOT_CONFIGURED') {
        return res.status(503).json({ error: 'Sandalphon no está configurado en el servidor (falta SANDALPHON_API_KEY).' });
    }
    if (err?.code === 'ECONNABORTED') {
        return res.status(504).json({ error: 'Timeout esperando a Sandalphon -- puede estar arrancando en frío, reintentá en 1-2 min.' });
    }
    // 22 oct 2026: antes esto devolvía solo el texto genérico -- sin
    // ningún detalle real, cada error quedaba sin poder diagnosticarse
    // sin acceso a los logs del servidor. Ahora se propaga el status
    // HTTP real + el mensaje de error que haya dado Sandalphon (o el
    // de la excepción, si no hubo respuesta -- ej. DNS/red).
    const detail = bodyDetail || err?.message || 'sin detalle';
    const statusPart = status ? ` (HTTP ${status})` : '';
    return res.status(502).json({ error: `${fallback || 'Error consultando Sandalphon'}${statusPart}: ${detail}` });
}

// ── Prospección: búsqueda en Google (clínicas/negocios por rubro+ubicación) ──
// Ruta renombrada de /sandalphon/google a /sandalphon/search (22 oct 2026):
// un path con "google" en el medio dispara el filtro de muchos
// bloqueadores de anuncios/privacidad (uBlock, Brave Shields) que lo
// tratan como tracking y lo cancelan del lado del navegador ANTES de
// que la request salga -- explica el fallo instantáneo reportado por
// el dueño, sin ningún error real llegando nunca al backend.
router.post('/sandalphon/search', (req, res) => {
    const { queries, maxPagesPerQuery, countryCode, languageCode, googleDomain } = req.body || {};
    if (!Array.isArray(queries) || queries.length === 0) {
        return res.status(400).json({ error: 'queries (array de texto) es requerido' });
    }
    pruneSearchJobs();
    const id = crypto.randomUUID();
    searchJobs.set(id, { status: 'running', createdAt: Date.now() });
    // Responde al instante -- el trabajo real sigue corriendo en el
    // servidor, no atado a esta conexión HTTP.
    res.json({ success: true, data: { id, status: 'running' } });

    sandalphonService.searchGoogle({ queries, maxPagesPerQuery, countryCode, languageCode, googleDomain })
        .then((data) => {
            searchJobs.set(id, { status: 'succeeded', createdAt: Date.now(), data });
        })
        .catch((err) => {
            const status = err?.response?.status;
            const bodyDetail = err?.response?.data?.error || err?.response?.data?.message || err?.message || 'sin detalle';
            console.error('[sandalphon search job]', status, bodyDetail);
            const error = err?.code === 'SANDALPHON_NOT_CONFIGURED'
                ? 'Sandalphon no está configurado en el servidor (falta SANDALPHON_API_KEY).'
                : `Error buscando en Google${status ? ` (HTTP ${status})` : ''}: ${bodyDetail}`;
            searchJobs.set(id, { status: 'failed', createdAt: Date.now(), error });
        });
});

router.get('/sandalphon/search-status/:id', (req, res) => {
    const job = searchJobs.get(req.params.id);
    if (!job) {
        return res.status(404).json({ error: 'Búsqueda no encontrada (puede haber expirado, 10 min de TTL)' });
    }
    res.json({ success: true, data: job });
});

// ── Prospección: rastrear sitios y extraer contactos reales (email/teléfono) ──
router.post('/sandalphon/crawl', async (req, res) => {
    try {
        const { startUrls, maxPages, maxDepth, useSitemaps, extractContacts } = req.body || {};
        if (!Array.isArray(startUrls) || startUrls.length === 0) {
            return res.status(400).json({ error: 'startUrls (array de URLs) es requerido' });
        }
        const data = await sandalphonService.crawlSite({ startUrls, maxPages, maxDepth, useSitemaps, extractContacts: extractContacts !== false });
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error rastreando el sitio');
    }
});

// ── Inteligencia de contenido: análisis de competencia en Instagram (NO leads) ──
router.post('/sandalphon/instagram', async (req, res) => {
    try {
        const { usernames, discoverQuery, discoverMaxProfiles, maxPostsPerProfile, daysBack, timeZone, brief } = req.body || {};
        if ((!Array.isArray(usernames) || usernames.length === 0) && !discoverQuery) {
            return res.status(400).json({ error: 'usernames o discoverQuery es requerido' });
        }
        const data = await sandalphonService.analyzeInstagram({
            usernames, discoverQuery, discoverMaxProfiles, maxPostsPerProfile, daysBack, timeZone, brief, async: true
        });
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error analizando Instagram');
    }
});

// ── Estado + resultados de un job async ──
router.get('/sandalphon/jobs/:id', async (req, res) => {
    try {
        const data = await sandalphonService.getJobStatus(req.params.id);
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error consultando el job');
    }
});

router.get('/sandalphon/jobs/:id/results', async (req, res) => {
    try {
        const { format, view } = req.query;
        const data = await sandalphonService.getJobResults(req.params.id, { format: format || 'json', view });
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error obteniendo resultados del job');
    }
});

module.exports = router;

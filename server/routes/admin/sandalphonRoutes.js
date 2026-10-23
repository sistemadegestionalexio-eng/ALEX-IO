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
const router = express.Router();
const sandalphonService = require('../../services/sandalphonService');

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
// que la request salga.
//
// 23 oct 2026: confirmado contra el código fuente real de Sandalphon
// (src/server.ts) que /google SÍ acepta "async" (mismo comportamiento
// que /crawl) -- responde 202 al instante con {id, status, ...}, sin
// esperar a que termine. searchGoogle() ya lo manda por default, así
// que esto queda igual de simple que /crawl -- sin ningún job store
// propio en este archivo, el navegador pollea el job REAL de Sandalphon
// con GET /sandalphon/jobs/:id, como los otros 2 flujos.
router.post('/sandalphon/search', async (req, res) => {
    try {
        const { queries, maxPagesPerQuery, countryCode, languageCode, googleDomain } = req.body || {};
        if (!Array.isArray(queries) || queries.length === 0) {
            return res.status(400).json({ error: 'queries (array de texto) es requerido' });
        }
        const data = await sandalphonService.searchGoogle({ queries, maxPagesPerQuery, countryCode, languageCode, googleDomain });
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error buscando en Google');
    }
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

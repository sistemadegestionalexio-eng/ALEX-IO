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
const dns = require('dns').promises;
const net = require('net');
const router = express.Router();
const sandalphonService = require('../../services/sandalphonService');

// 23 oct 2026: Sandalphon (src/input.ts, confirmado contra el código
// fuente real) solo valida que startUrls empiece con http(s)://, sin
// chequear el host -- la propia guía de deploy de Sandalphon marca esto
// como pendiente de revisión (SSRF) antes de exponerlo a terceros. Acá
// no hay terceros (solo SuperAdmin), pero igual conviene una barrera
// defensiva de este lado antes de reenviar nada: bloquea loopback,
// rangos privados (RFC1918), link-local (incluye 169.254.169.254, el
// endpoint de metadata de la nube -- blanco clásico de SSRF). No
// protege contra DNS rebinding (un hostname público que resuelve a una
// IP privada en el momento exacto del fetch de Sandalphon, después de
// este chequeo) -- mitigación razonable para un panel interno, no una
// garantía completa.
function isPrivateOrLoopbackIp(ip) {
    if (net.isIPv6(ip)) {
        const low = ip.toLowerCase();
        return low === '::1' || low.startsWith('fe80:') || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('::ffff:127.');
    }
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true; // formato raro -> rechazar por las dudas
    const [a, b] = parts;
    if (a === 127) return true; // loopback
    if (a === 10) return true; // RFC1918
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 169 && b === 254) return true; // link-local, incluye metadata de nube
    if (a === 0) return true;
    return false;
}

async function assertPublicUrls(urls) {
    for (const raw of urls) {
        let hostname;
        try {
            hostname = new URL(raw).hostname;
        } catch {
            throw new Error(`URL inválida: ${raw}`);
        }
        const lowerHost = hostname.toLowerCase();
        if (lowerHost === 'localhost' || lowerHost.endsWith('.local') || lowerHost.endsWith('.internal')) {
            throw new Error(`Host no permitido (interno): ${hostname}`);
        }
        if (net.isIP(hostname)) {
            if (isPrivateOrLoopbackIp(hostname)) throw new Error(`IP no permitida (privada/interna): ${hostname}`);
            continue;
        }
        let addresses;
        try {
            addresses = await dns.lookup(hostname, { all: true, verbatim: true });
        } catch {
            throw new Error(`No se pudo resolver el host: ${hostname}`);
        }
        if (addresses.some((a) => isPrivateOrLoopbackIp(a.address))) {
            throw new Error(`El host resuelve a una IP privada/interna: ${hostname}`);
        }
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
        try {
            await assertPublicUrls(startUrls);
        } catch (guardErr) {
            return res.status(400).json({ error: guardErr.message });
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

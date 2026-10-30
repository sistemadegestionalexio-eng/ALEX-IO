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
 *   - Inteligencia de contenido: /sandalphon/instagram, /sandalphon/facebook
 *     (agregado 29 oct 2026) -- análisis de competencia, para decidir qué
 *     publicar (sección 7 de la estrategia comercial), NO leads contactables.
 */
const express = require('express');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const router = express.Router();
const sandalphonService = require('../../services/sandalphonService');
const { enqueueOutreachBatch } = require('../../services/prospectingOutreachService');
const { supabase, supabaseAdmin } = require('../../services/supabaseClient');
const dbClient = () => supabaseAdmin || supabase;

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
// 23 oct 2026, segunda vuelta: la simplificación anterior (commit
// 28450b4) seguía rota -- aunque Sandalphon responda rápido con
// async:true, este handler todavía hacía `await` sobre ESA llamada
// antes de contestarle al navegador. Si Sandalphon tardó en "despertar"
// (Render gratuito, mismo problema de siempre), el round-trip entero
// (nuestro backend -> Sandalphon -> nuestro backend) podía seguir
// superando los 20-45s del timeout del navegador -- mismo síntoma
// reportado de nuevo ("timeout 20000ms"), sin importar que Sandalphon
// en sí ya no bloqueara.
//
// Fix real: el navegador NUNCA espera ninguna llamada de red a
// Sandalphon, ni siquiera la primera. Este handler responde al
// instante con un id propio; en el fondo, pide el job real a
// Sandalphon (tarde lo que tarde) y lo guarda en `handoffs`. El
// frontend pollea GET /search-status/:id hasta recibir el id REAL de
// Sandalphon, y ahí se cambia a pollear GET /jobs/:id (el mismo
// endpoint compartido que ya usan rastreo/Instagram) -- la vida de
// `handoffs` es corta (solo hasta que Sandalphon confirma el job), no
// todo el ciclo de la búsqueda.
const handoffs = new Map();
const HANDOFF_TTL_MS = 5 * 60 * 1000;

function pruneHandoffs() {
    const cutoff = Date.now() - HANDOFF_TTL_MS;
    for (const [id, h] of handoffs) {
        if (h.createdAt < cutoff) handoffs.delete(id);
    }
}

router.post('/sandalphon/search', (req, res) => {
    const { queries, maxPagesPerQuery, countryCode, languageCode, googleDomain, saveHtml } = req.body || {};
    if (!Array.isArray(queries) || queries.length === 0) {
        return res.status(400).json({ error: 'queries (array de texto) es requerido' });
    }
    pruneHandoffs();
    const handoffId = crypto.randomUUID();
    handoffs.set(handoffId, { status: 'pending', createdAt: Date.now() });
    res.json({ success: true, data: { handoffId, status: 'pending' } });

    sandalphonService.searchGoogle({ queries, maxPagesPerQuery, countryCode, languageCode, googleDomain, saveHtml: saveHtml === true })
        .then((data) => {
            handoffs.set(handoffId, { status: 'delegated', createdAt: Date.now(), sandalphonJobId: data?.id });
        })
        .catch((err) => {
            const status = err?.response?.status;
            const bodyDetail = err?.response?.data?.error || err?.response?.data?.message || err?.message || 'sin detalle';
            console.error('[sandalphon search handoff]', status, bodyDetail);
            const error = err?.code === 'SANDALPHON_NOT_CONFIGURED'
                ? 'Sandalphon no está configurado en el servidor (falta SANDALPHON_API_KEY).'
                : `Error buscando en Google${status ? ` (HTTP ${status})` : ''}: ${bodyDetail}`;
            handoffs.set(handoffId, { status: 'failed', createdAt: Date.now(), error });
        });
});

router.get('/sandalphon/search-status/:handoffId', (req, res) => {
    const h = handoffs.get(req.params.handoffId);
    if (!h) {
        return res.status(404).json({ error: 'Búsqueda no encontrada (puede haber expirado)' });
    }
    res.json({ success: true, data: h });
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

// ── Prospección: negocios vía OpenStreetMap (gratis, sin proxy) -- 30 oct 2026, Fase 1 Harvey ──
// Cobertura real desigual por rubro -- ver nota completa en sandalphonService.js.
router.post('/sandalphon/osm', async (req, res) => {
    try {
        const { term, location, radiusKm, maxResults } = req.body || {};
        if (!term || !location) {
            return res.status(400).json({ error: 'term y location son requeridos' });
        }
        const data = await sandalphonService.searchOsm({ term, location, radiusKm, maxResults, async: true });
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error buscando en OpenStreetMap');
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

// ── Inteligencia de contenido: Páginas públicas de Facebook (NO leads) -- 29 oct 2026 ──
router.post('/sandalphon/facebook', async (req, res) => {
    try {
        const { pages, renderingMode, brief } = req.body || {};
        if (!Array.isArray(pages) || pages.length === 0) {
            return res.status(400).json({ error: 'pages (array de usernames, @handles o URLs de facebook.com) es requerido' });
        }
        const data = await sandalphonService.scrapeFacebook({ pages, renderingMode, brief, async: true });
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error analizando Facebook');
    }
});

// ── Diagnóstico: ¿los proxies configurados conectan de verdad? (29 oct 2026) ──
// Confirma si están fallando (credenciales vencidas/sin crédito/etc) sin
// tener que lanzar y esperar una campaña real para descubrirlo.
router.get('/sandalphon/proxy-health', async (req, res) => {
    try {
        const data = await sandalphonService.checkProxyHealth();
        res.json({ success: true, data });
    } catch (err) {
        errorResponse(res, err, 'Error chequeando los proxies');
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

// ── Prospección: Fase 4 del plan de Harvey -- primer contacto por email ──
// Redacta, pasa por el gate (outreachGate.js) y encola para aprobación
// humana vía email -- nunca manda nada directo. Ver
// prospectingOutreachService.js para el detalle completo.
router.post('/sandalphon/prospecting/queue', async (req, res) => {
    try {
        const { leads } = req.body || {};
        if (!Array.isArray(leads) || leads.length === 0) {
            return res.status(400).json({ error: 'leads (array de {source, business_name, email, phone?, website?, city?, category?}) es requerido' });
        }
        const invalid = leads.find((l) => !l.business_name || !l.email || !['google', 'osm', 'manual'].includes(l.source));
        if (invalid) {
            return res.status(400).json({ error: 'Cada lead necesita business_name, email y source válido (google|osm|manual)' });
        }
        const results = await enqueueOutreachBatch(leads);
        const summary = {
            total: results.length,
            queued: results.filter((r) => r.result.queued).length,
            skipped: results.filter((r) => !r.result.queued).map((r) => ({ business_name: r.lead.business_name, reason: r.result.reason })),
        };
        res.json({ success: true, data: summary });
    } catch (err) {
        errorResponse(res, err, 'Error encolando la tanda de prospección');
    }
});

router.get('/sandalphon/prospecting/queue', async (req, res) => {
    try {
        const { data, error } = await dbClient()
            .from('prospecting_outreach_queue')
            .select('id, source, business_name, email, phone, city, category, draft_subject, status, created_at, resolved_at, error_message')
            .order('created_at', { ascending: false })
            .limit(100);
        if (error) throw error;
        res.json({ success: true, data: data || [] });
    } catch (err) {
        errorResponse(res, err, 'Error listando la cola de prospección');
    }
});

module.exports = router;

// Dynamic CORS system (Supabase-backed authorized domains cache +
// cors() options), extracted from index.js (refactor: task #35, no
// behavior change — pure cut/paste/rewire).
const { supabase } = require('../services/supabaseClient');

// --- Static allowed-origins list (logged at boot only, informational) ---
const productionOrigins = [
    'https://whatsapp-fullstack-1-yjao.onrender.com',
    process.env.RENDER_EXTERNAL_URL // Dynamic from Render
].filter(Boolean);

const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : [];

// Always include production defaults
productionOrigins.forEach(o => {
    if (!allowedOrigins.includes(o)) allowedOrigins.push(o);
});

// Localhost only in non-production
if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.push('http://localhost:5173', 'http://localhost:3000');
}

console.log(`🔒 [SECURITY] Allowed Origins: ${allowedOrigins.join(', ')}`);

// SECURITY FIX: `origin.endsWith('alexio.online')` (the old check) matches
// ANY string ending in that literal substring — including attacker-controlled
// domains like "https://evilalexio.online" or "https://notalexio.online".
// Parse the actual hostname and require an exact match or a real subdomain
// (with a dot boundary) instead.
function isAlexioOnlineOrigin(origin) {
    try {
        const hostname = new URL(origin).hostname.toLowerCase();
        return hostname === 'alexio.online' || hostname.endsWith('.alexio.online');
    } catch {
        return false;
    }
}

// --- Dynamic CORS system (Hardened) ---
// Cache de dominios autorizados (se refresca cada 5 minutos)
let authorizedDomains = new Set();
let domainsLastRefreshed = 0;

async function refreshAuthorizedDomains() {
    const now = Date.now();
    if (now - domainsLastRefreshed < 5 * 60 * 1000) return; // cache de 5 min

    try {
        const { data: partners } = await supabase
            .from('partners')
            .select('custom_domain')
            .eq('status', 'active')
            .not('custom_domain', 'is', null);

        const domains = new Set();
        // Add static ones (Legacy/staging and production Render environments)
        const list = [
            'https://whatsapp-fullstack-1-yjao.onrender.com',
            'https://www.whatsapp-fullstack-1-yjao.onrender.com',
            'https://whatsapp-fullstack-ylsx.onrender.com',
            'https://whatsapp-fullstack-y1sx.onrender.com'
        ];
        // Localhost is only permitted in non-production environments
        if (process.env.NODE_ENV !== 'production') {
            list.push('http://localhost:5173', 'http://localhost:3000');
        }
        if (process.env.RENDER_EXTERNAL_URL) list.push(process.env.RENDER_EXTERNAL_URL);
        if (process.env.ALLOWED_ORIGINS) {
            process.env.ALLOWED_ORIGINS.split(',').forEach(o => list.push(o.trim()));
        }
        list.forEach(d => domains.add(d));

        (partners || []).forEach(p => {
            if (p.custom_domain) {
                // Normalizar: quitar https://, www., slash final
                const normalized = p.custom_domain
                    .replace(/^https?:\/\//, '')
                    .replace(/^www\./, '')
                    .replace(/\/$/, '')
                    .toLowerCase();
                domains.add(`https://${normalized}`);
                domains.add(`https://www.${normalized}`);
            }
        });

        authorizedDomains = domains;
        domainsLastRefreshed = now;
    } catch (err) {
        console.error('[CORS] Error al refrescar dominios:', err.message);
    }
}

// Llamar al inicio y refrescar periódicamente
refreshAuthorizedDomains().catch(console.error);
// .unref() (pedido A, 12 dic 2026): este interval corre desde que se importa
// el módulo. Sin unref(), cualquier test que requiera este archivo (directo
// o indirecto) cuelga el proceso -- el server HTTP real ya mantiene vivo el
// proceso por su cuenta, así que esto no cambia el comportamiento en prod.
setInterval(() => refreshAuthorizedDomains().catch(console.error), 5 * 60 * 1000).unref();

const corsOptions = {
    origin: async (origin, callback) => {
        // Sin origen = Postman, curl, server-to-server → permitir
        if (!origin) return callback(null, true);

        // Localhost solo en desarrollo
        if (process.env.NODE_ENV !== 'production' && origin && origin.includes('localhost')) {
            return callback(null, true);
        }

        // Refrescar cache si es necesario y verificar
        await refreshAuthorizedDomains();

        if (authorizedDomains.has(origin) || isAlexioOnlineOrigin(origin)) {
            return callback(null, true);
        }

        console.warn(`[SECURITY] Blocked CORS request from: ${origin}`);
        callback(new Error(`Origen no autorizado: ${origin}`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-id', 'X-Requested-With', 'Accept', 'Origin']
};

// Used by POST /api/superadmin/refresh-cors-cache to force a refresh
// on-demand instead of waiting for the 5-minute cache window.
async function invalidateDomainsCache() {
    domainsLastRefreshed = 0; // forzar refresh en próxima request
    await refreshAuthorizedDomains();
    return authorizedDomains.size;
}

module.exports = {
    corsOptions,
    refreshAuthorizedDomains,
    invalidateDomainsCache,
    isAlexioOnlineOrigin,
};

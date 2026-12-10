/**
 * server/services/vibecloudCatalogClient.js
 *
 * Cliente hacia la API de catálogo de VibeCloud (docs/api-catalogo-bot.md
 * del lado de VibeCloud, confirmado contra su código real en
 * routers/catalog_orders.py): el bot de WhatsApp de ALEX IO lee el
 * catálogo real del comercio y deja el pedido ahí -- nunca inventa precio
 * ni stock (ver docs/PENDIENTES-ALEXIO.md, ítem 2).
 *
 * Auth: Bearer <clave con alcance "catalog">, una por tenant -- el comercio
 * la crea en su panel de VibeCloud (POST /panel/api-keys?scope=catalog).
 * El comercio sale de la clave: nunca se manda un tenant_id en el request.
 *
 * Guardado de la clave: mismo patrón de credenciales cifradas que ya usa
 * todo el proyecto (whatsapp_sessions.credentials_encrypted, ver
 * routes/saas/channelCredentialsRoutes.js) -- sin tabla ni columna nueva,
 * a propósito: docs/PENDIENTES-ALEXIO.md dice explícito que no se toca el
 * esquema de la base antes del lanzamiento del 30/12 con clientes reales.
 * Se reusa la fila genérica de whatsapp_sessions bajo un provider propio
 * ('vibecloud_catalog') en vez de la ruta de canales de mensajería
 * (channelCredentialsRoutes.js), porque esta clave no es un canal y no
 * debe pasar por el plan-gating pensado para esos.
 */
const axios = require('axios');
const { supabaseAdmin: supabase } = require('./supabaseClient');
const { encrypt, decrypt } = require('../utils/encryptionHelper');

const CATALOG_PROVIDER = 'vibecloud_catalog';
const VIBECLOUD_CATALOG_API_BASE = process.env.VIBECLOUD_CATALOG_API_BASE_URL || 'https://vibecloud-backend-5iw2.onrender.com';

function catalogInstanceId(tenantId) {
    return `${CATALOG_PROVIDER}_${String(tenantId).substring(0, 8)}`;
}

async function getCatalogApiKey(tenantId) {
    if (!tenantId || !supabase) return null;
    const { data, error } = await supabase
        .from('whatsapp_sessions')
        .select('credentials_encrypted')
        .eq('instance_id', catalogInstanceId(tenantId))
        .maybeSingle();
    if (error || !data?.credentials_encrypted) return null;
    try {
        return JSON.parse(decrypt(data.credentials_encrypted)).apiKey || null;
    } catch (_) {
        return null;
    }
}

async function saveCatalogApiKey(tenantId, apiKey) {
    const { error } = await supabase
        .from('whatsapp_sessions')
        .upsert({
            instance_id:           catalogInstanceId(tenantId),
            session_id:            catalogInstanceId(tenantId),
            key_type:              'metadata',
            key_id:                'status',
            credentials_encrypted: encrypt(JSON.stringify({ apiKey })),
            tenant_id:             tenantId,
            provider:              CATALOG_PROVIDER,
            status:                'online',
            company_name:          'VibeCloud Catálogo',
            updated_at:            new Date().toISOString()
        }, { onConflict: 'instance_id' });
    if (error) throw error;
}

async function deleteCatalogApiKey(tenantId) {
    const { error } = await supabase
        .from('whatsapp_sessions')
        .delete()
        .eq('instance_id', catalogInstanceId(tenantId))
        .eq('tenant_id', tenantId);
    if (error) throw error;
}

function authHeaders(apiKey) {
    return { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
}

/**
 * GET /api/v1/catalog/products -- hasta 300 productos, { products: [...] }.
 * Devuelve null si el tenant no tiene clave configurada todavía (distinto
 * de una lista vacía, que sí es una respuesta real de VibeCloud).
 */
async function fetchCatalogProducts(tenantId) {
    const apiKey = await getCatalogApiKey(tenantId);
    if (!apiKey) return null;

    const response = await axios.get(`${VIBECLOUD_CATALOG_API_BASE}/api/v1/catalog/products`, {
        headers: authHeaders(apiKey),
        timeout: 15000
    });
    return response.data.products || [];
}

/**
 * POST /api/v1/catalog/orders -- crea un pedido pendiente (no toca stock,
 * el comercio lo confirma en su panel). `lines` = [{id, qty}].
 * Lanza el mismo mensaje que mandó VibeCloud en 422 (motivo real: pedido
 * vacío, cantidad fuera de rango, producto que ya no existe, etc.) para
 * que el caller se lo devuelva a la IA en vez de un error genérico.
 */
async function createCatalogOrder(tenantId, { lines, name, phone, note }) {
    const apiKey = await getCatalogApiKey(tenantId);
    if (!apiKey) return { error: 'VIBECLOUD_CATALOG_NOT_CONFIGURED' };

    try {
        const response = await axios.post(`${VIBECLOUD_CATALOG_API_BASE}/api/v1/catalog/orders`,
            { items: lines, name, phone, note },
            { headers: authHeaders(apiKey), timeout: 15000 }
        );
        return response.data;
    } catch (error) {
        const detail = error.response?.data?.detail;
        return { error: detail || error.message };
    }
}

module.exports = {
    CATALOG_PROVIDER,
    catalogInstanceId,
    getCatalogApiKey,
    saveCatalogApiKey,
    deleteCatalogApiKey,
    fetchCatalogProducts,
    createCatalogOrder
};

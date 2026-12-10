/**
 * server/services/catalogTools.js
 *
 * Herramientas reales (OpenAI function calling) para que la IA muestre el
 * catálogo REAL de VibeCloud y deje pedidos reales, en vez de inventar
 * precio o stock (ver docs/PENDIENTES-ALEXIO.md, ítem 2: "no inventar
 * precio si no lo sabe" -- mismo criterio que ya aplica quoteTools.js para
 * cotizaciones, acá con el catálogo de VibeCloud en vez de la tabla
 * `services` propia).
 *
 * Entrega: solo retiro en el local (no hay envíos) -- VibeCloud no pide
 * dirección, por eso esta tool tampoco.
 *
 * El pedido queda PENDIENTE del lado de VibeCloud: no descuenta stock, el
 * comercio lo confirma en su panel (Panel → Mi sitio → Pedidos del
 * catálogo). Esta tool solo deja el pedido y devuelve el número; no hay
 * "confirmar" ni "cancelar" acá, eso es exclusivo del panel de VibeCloud.
 */
const { fetchCatalogProducts, createCatalogOrder, getCatalogApiKey } = require('./vibecloudCatalogClient');

function getCatalogToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'list_catalog_products',
                description: 'Devuelve el catálogo REAL de productos del negocio (VibeCloud), con precio, categoría y si está "a consultar". Usar SIEMPRE antes de mencionar productos, precios o stock -- nunca inventarlos. "on_request: true" significa que ese producto no tiene precio cargado y lo atiende el comercio a mano.',
                parameters: { type: 'object', properties: {}, required: [] }
            }
        },
        {
            type: 'function',
            function: {
                name: 'create_catalog_order',
                description: 'Deja un pedido REAL en VibeCloud con los productos que el cliente confirmó. El pedido queda pendiente -- el comercio lo confirma desde su panel, no hace falta pedir dirección (entrega es solo retiro en el local). Usar solo después de que el cliente confirmó explícitamente qué productos/variantes y en qué cantidad quiere.',
                parameters: {
                    type: 'object',
                    properties: {
                        items: {
                            type: 'array',
                            description: 'Productos a pedir, con el id EXACTO tal como lo devolvió list_catalog_products (puede ser "<producto>" o "<producto>-<variante>").',
                            items: {
                                type: 'object',
                                properties: {
                                    id: { type: 'string' },
                                    qty: { type: 'number', description: 'Cantidad pedida, por defecto 1' }
                                },
                                required: ['id']
                            }
                        },
                        name: { type: 'string', description: 'Nombre del cliente, si lo dio. Opcional.' },
                        phone: { type: 'string', description: 'WhatsApp del cliente. Opcional -- si no se pasa, se usa el número con el que está escribiendo.' },
                        note: { type: 'string', description: 'Aclaración del cliente (ej. horario de retiro). Opcional.' }
                    },
                    required: ['items']
                }
            }
        }
    ];
}

/**
 * Ejecuta una tool call real. `context` = { tenantId, defaultPhone }
 * `defaultPhone` es el número real del canal (remoteJid/senderId) -- igual
 * que en bookingTools.js, se usa como respaldo si el modelo no pasó
 * `phone`, nunca se inventa un teléfono falso.
 */
async function executeCatalogTool(toolName, args, context) {
    const { tenantId, defaultPhone } = context;

    switch (toolName) {
        case 'list_catalog_products': {
            const products = await fetchCatalogProducts(tenantId);
            if (products === null) return { error: 'Este negocio todavía no tiene el catálogo de VibeCloud conectado.' };
            return { products };
        }

        case 'create_catalog_order': {
            const rawItems = Array.isArray(args.items) ? args.items : [];
            if (rawItems.length === 0) {
                return { error: 'No se especificó ningún producto para el pedido.' };
            }

            // Igual que generate_quote en quoteTools.js: la cantidad se
            // sanea acá, nunca se confía en lo que mande el modelo sin
            // chequear (rango real de VibeCloud: 1-999 por línea).
            const lines = rawItems.map(it => {
                const rawQty = Number(it.qty);
                const qty = Number.isFinite(rawQty) && rawQty > 0 && rawQty <= 999 ? Math.floor(rawQty) : 1;
                return { id: String(it.id), qty };
            });

            const result = await createCatalogOrder(tenantId, {
                lines,
                name: args.name || undefined,
                phone: args.phone || defaultPhone || undefined,
                note: args.note || undefined
            });

            if (result.error) return { error: result.error };
            return { success: true, order_id: result.id, status: result.status, total: result.total };
        }

        default:
            return { error: `Tool desconocida: ${toolName}` };
    }
}

/**
 * ¿Este tenant tiene la clave "catalog" de VibeCloud configurada? Mismo
 * criterio que tenantHasScheduling/tenantHasQuotableServices -- si no, no
 * se agregan estas tools al loop de function-calling.
 */
async function tenantHasCatalog(tenantId) {
    if (!tenantId) return false;
    return !!(await getCatalogApiKey(tenantId));
}

module.exports = {
    getCatalogToolDefinitions,
    executeCatalogTool,
    tenantHasCatalog
};

/**
 * server/services/quoteTools.js
 *
 * Herramientas reales (OpenAI function calling) para que la IA cotice
 * productos/servicios REALES parametrizados por el tenant, en vez de
 * dejar que el modelo invente precios (ver alexBrain.js, Módulo Premium
 * de GENERATE_QUOTE_PDF, que se niega a inventar un número si no lo
 * tiene confirmado).
 *
 * Reusa `services` (la misma tabla que ya usa bookingTools.js/
 * ServicesTab.jsx para turnos -- columna `price` ya existente desde
 * 13_APPOINTMENT_SCHEDULING.sql) en vez de crear un catálogo de
 * productos aparte. El tenant ya puede parametrizar nombre/precio/
 * descripción desde ServicesTab.jsx -- esta es la misma fuente de
 * verdad, no una nueva.
 *
 * El total SIEMPRE se calcula acá, en JS determinístico -- nunca se
 * confía en la aritmética del modelo (mismo criterio que
 * create_appointment en bookingTools.js reusa availabilityService.js
 * real en vez de dejar que la IA invente horarios).
 */

const { getTenantDb } = require('../utils/tenantHelper');

function getQuoteToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'list_priced_services',
                description: 'Devuelve la lista real de servicios/productos con su precio configurado en este negocio. Usar SIEMPRE antes de mencionar un precio o armar una cotización -- nunca inventar precios ni nombres.',
                parameters: { type: 'object', properties: {}, required: [] }
            }
        },
        {
            type: 'function',
            function: {
                name: 'generate_quote',
                description: 'Genera un PDF de cotización real con los precios configurados del negocio y se lo manda al cliente en este mismo chat. Usar solo después de que el cliente confirmó explícitamente qué servicios/productos y en qué cantidad quiere cotizar.',
                parameters: {
                    type: 'object',
                    properties: {
                        items: {
                            type: 'array',
                            description: 'Servicios/productos a cotizar, con nombre EXACTO tal como lo devolvió list_priced_services.',
                            items: {
                                type: 'object',
                                properties: {
                                    service_name: { type: 'string' },
                                    quantity: { type: 'number', description: 'Cantidad pedida, por defecto 1' }
                                },
                                required: ['service_name']
                            }
                        },
                        client_name: { type: 'string', description: 'Nombre del cliente para el encabezado del PDF, si lo dio' }
                    },
                    required: ['items']
                }
            }
        }
    ];
}

// 5 nov 2026 (roadmap Enterprise de citas, mismo hallazgo que
// bookingTools.js): `.limit(1).maybeSingle()` tomaba el primer servicio
// parecido en silencio con 2+ coincidencias. Ahora desambigua en vez de
// adivinar -- mismo criterio ya aplicado en bookingTools.js, duplicado
// acá a propósito (función de una línea, no vale acoplar los 2 módulos
// solo para esto).
async function findPricedServicesByName(db, name) {
    const { data } = await db.from('services').select('id, name, price').ilike('name', `%${name}%`).gt('price', 0).limit(5);
    return data || [];
}

function resolveUniquePricedService(matches, searchedName) {
    if (matches.length === 0) {
        return { error: `No existe un servicio con precio configurado llamado "${searchedName}". Usá list_priced_services para ver los reales.` };
    }
    if (matches.length > 1) {
        const names = matches.map(m => m.name).join(', ');
        return { error: `Hay más de un servicio con precio configurado que coincide con "${searchedName}": ${names}. Preguntale al cliente cuál de estos quiere, exactamente.` };
    }
    return { match: matches[0] };
}

async function getTenantCurrency(db) {
    const { data } = await db.from('business_settings').select('default_currency').maybeSingle();
    return data?.default_currency || 'USD';
}

/**
 * Ejecuta una tool call real. `context` = { tenantId, companyName, clientNameFallback }
 * El resultado de `generate_quote` incluye `_pdfBuffer` -- el caller
 * (alexBrain.js) debe sacarlo antes de serializar el resultado como
 * mensaje de tool (un Buffer no tiene sentido en ese JSON) y usarlo
 * como `quotePdfBuffer` de la respuesta final.
 */
async function executeQuoteTool(toolName, args, context) {
    const { tenantId, companyName, clientNameFallback } = context;
    const db = getTenantDb(tenantId);

    switch (toolName) {
        case 'list_priced_services': {
            const { data } = await db.from('services').select('name, price, description').gt('price', 0);
            return {
                services: (data || []).map(s => ({
                    name: s.name,
                    price: Number(s.price),
                    description: s.description || null
                }))
            };
        }

        case 'generate_quote': {
            const rawItems = Array.isArray(args.items) ? args.items : [];
            if (rawItems.length === 0) {
                return { error: 'No se especificó ningún servicio/producto para cotizar.' };
            }

            const resolvedItems = [];
            for (const it of rawItems) {
                const resolved = resolveUniquePricedService(await findPricedServicesByName(db, it.service_name), it.service_name);
                if (resolved.error) return resolved;
                const svc = resolved.match;
                // 7 nov 2026 (auditoría Wolf/Franqui): sin tope ni chequeo de
                // finitud, un quantity extremo (ej. 1e300, o Infinity vía un
                // cliente que no sanitiza JSON) se propagaba a totalAmount y
                // al PDF -- nunca pasaba por la validación implícita que
                // antes imponía la ventana de contexto del LLM cuando esta
                // tool solo se llamaba por function-calling.
                const rawQty = Number(it.quantity);
                const quantity = Number.isFinite(rawQty) && rawQty > 0 && rawQty <= 1000 ? rawQty : 1;
                const unitPrice = Number(svc.price);
                // Cálculo determinístico en JS -- nunca dejar que el LLM haga esta cuenta.
                const lineAmount = Math.round(unitPrice * quantity * 100) / 100;
                resolvedItems.push({
                    description: quantity > 1 ? `${svc.name} x${quantity}` : svc.name,
                    amount: lineAmount
                });
            }

            const totalAmount = Math.round(resolvedItems.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
            const currency = await getTenantCurrency(db);

            const pdfService = require('./pdfService');
            const buffer = await pdfService.generateQuotePDF({
                clientName: args.client_name || clientNameFallback || 'Cliente',
                companyName: companyName || 'Nuestra Empresa',
                items: resolvedItems,
                totalAmount,
                currency
            });

            return {
                success: true,
                totalAmount,
                currency,
                itemCount: resolvedItems.length,
                _pdfBuffer: buffer
            };
        }

        default:
            return { error: `Tool desconocida: ${toolName}` };
    }
}

/**
 * ¿Este tenant tiene al menos un servicio/producto con precio real
 * configurado? Mismo criterio que tenantHasScheduling en bookingTools.js
 * -- si no, la IA sigue con el mecanismo viejo de la etiqueta
 * GENERATE_QUOTE_PDF (que se niega a cotizar sin datos confirmados, ver
 * alexBrain.js).
 */
async function tenantHasQuotableServices(tenantId) {
    if (!tenantId) return false;
    const db = getTenantDb(tenantId);
    const { count } = await db.from('services').select('id', { count: 'exact', head: true }).gt('price', 0);
    return !!count;
}

module.exports = {
    getQuoteToolDefinitions,
    executeQuoteTool,
    tenantHasQuotableServices
};

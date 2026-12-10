// Gate de intención pre-llamada pesada -- inspirado en el paquete standalone
// intent-compiler (C:\Users\Admin2\Documents\intent-compiler), pero NO es una
// integración literal de ese paquete: intent-compiler extrae la intención de
// un PEDIDO DE CONTENIDO/CONFIGURACIÓN ("haceme un video vendiendo mi taller
// mecánico" -- mismo territorio que el Prompt Wizard), no la de un mensaje
// suelto de un cliente final en una charla de WhatsApp ya en curso. Pasarle
// el mensaje del cliente final a su gatekeeper real (objetivo/rubro del
// NEGOCIO) casi siempre fallaría pidiéndole al cliente final "¿a qué rubro
// pertenece tu negocio?", que no tiene sentido en ese punto de la charla.
//
// Lo que sí se reutiliza de intent-compiler, como patrón, no como código:
//   - Capa 1 (extractor.py): modelo chico/rápido, salida forzada por
//     tool_choice en vez de parsear JSON libre -- para no agregar el mismo
//     tipo de fragilidad que ya tiene el Sync Risk Gate de alexBrain.js
//     (markdown-fence stripping + JSON.parse a mano).
//   - La regla de oro del README: nunca inventar un dato de negocio. Acá no
//     hay "datos_faltantes" que preguntarle al cliente -- en vez de bloquear,
//     cuando el cliente pregunta precio/catálogo se agrega una instrucción
//     explícita de ESTE turno para la llamada pesada, pidiéndole al modelo
//     que lo diga en vez de inventar un número (misma frase que usa
//     dialects/alexio.py del paquete original).
//
// Complementa, no reemplaza, a services/intentClassifier.js: ese clasificador
// por keywords sigue siendo lo que usa el endpoint de analytics (lectura
// post-hoc, gratis, determinístico -- no tiene sentido pagar un modelo para
// eso). Este gate es un paso NUEVO que hoy no existía: no había ningún check
// de intención antes de la llamada pesada (alexBrain.generateResponse).
// Nota: NO se importa ./observability acá a propósito -- esa carga, en
// cascada, node-cron + supabaseClient + autoHealingService + alertService, lo
// que deja timers/intervals corriendo que impiden que `node --test` termine
// solo (confirmado: requerir este módulo alcanza para colgar el proceso
// aunque los tests ya terminaron). whatsappSaas.js en producción ya carga
// observability.js de todos modos, así que esto no evita ningún costo real
// en producción -- solo evita que este módulo, liviano y testeable solo, se
// vuelva pesado de importar en los tests. La latencia se mide a mano
// (Date.now()) y se logea, que es lo que pide medir y reportar la tarea.
const Anthropic = require('@anthropic-ai/sdk');
const { MODELS } = require('../config/aiModels');

const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const GATE_TIMEOUT_MS = Number(process.env.INTENT_GATE_TIMEOUT_MS || 2500);

let defaultClient = null;
function getDefaultClient() {
    if (!ANTHROPIC_KEY) return null;
    if (!defaultClient) defaultClient = new Anthropic({ apiKey: ANTHROPIC_KEY });
    return defaultClient;
}

const EXTRACTION_TOOL = {
    name: 'clasificar_mensaje_entrante',
    description: 'Clasifica un mensaje entrante de un cliente final en una charla de WhatsApp ya en curso.',
    input_schema: {
        type: 'object',
        properties: {
            intencion: { type: 'string', enum: ['ventas', 'soporte', 'otros'] },
            pregunta_precio_o_catalogo: {
                type: 'boolean',
                description: 'true si el cliente pide un precio, disponibilidad/stock o un dato concreto de catálogo de un producto o servicio puntual',
            },
            confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
        },
        required: ['intencion', 'pregunta_precio_o_catalogo', 'confianza'],
    },
};

const SYSTEM = (
    'Sos el clasificador de intención de un bot de WhatsApp de ventas/soporte. ' +
    'Clasificás el mensaje del cliente, no lo respondés. No inventes si el ' +
    'cliente pidió o no un precio/catálogo: marcá pregunta_precio_o_catalogo ' +
    'solo cuando el mensaje lo pida explícita o claramente.'
);

// Mismo texto que dialects/alexio.py del paquete intent-compiler: la regla
// de "no inventar precio/catálogo" vale igual acá aunque el mecanismo que la
// aplica sea distinto (ahí compila reglas de calificación, acá es una nota
// de turno para la llamada pesada).
const PRICE_CATALOG_ADDENDUM = (
    '\n\n[Nota de este turno: el cliente está preguntando por precio, ' +
    'disponibilidad o catálogo. Si no tenés el dato exacto para esto, decilo ' +
    'explícitamente en vez de inventar un número.]'
);

const FAIL_OPEN_RESULT = Object.freeze({
    intencion: 'otros',
    pregunta_precio_o_catalogo: false,
    confianza: 'baja',
    gateFailed: true,
});

function withTimeout(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('INTENT_GATE_TIMEOUT')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Clasifica el mensaje entrante antes de la llamada pesada. Falla abierto:
 * si el modelo chico no responde a tiempo o la API key no está configurada,
 * nunca bloquea ni retrasa la respuesta real al cliente -- devuelve un
 * resultado neutro y deja seguir.
 */
async function classifyAndGate(rawMessage, { client } = {}) {
    const text = String(rawMessage || '').trim();
    if (!text) return { ...FAIL_OPEN_RESULT, gateFailed: false };

    const anthropic = client || getDefaultClient();
    if (!anthropic) {
        console.warn('[intentGate] ANTHROPIC_API_KEY no configurada -- gate omitido (fail-open).');
        return { ...FAIL_OPEN_RESULT };
    }

    const startedAt = Date.now();
    try {
        const response = await withTimeout(
            anthropic.messages.create({
                model: MODELS.CLAUDE_FAST,
                max_tokens: 200,
                temperature: 0,
                system: SYSTEM,
                tools: [EXTRACTION_TOOL],
                tool_choice: { type: 'tool', name: 'clasificar_mensaje_entrante' },
                messages: [{ role: 'user', content: text }],
            }),
            GATE_TIMEOUT_MS
        );

        const latencyMs = Date.now() - startedAt;
        const toolUse = response?.content?.find((block) => block.type === 'tool_use');
        if (!toolUse) throw new Error('INTENT_GATE_NO_TOOL_USE');

        console.log(`[intentGate] clasificado en ${latencyMs}ms:`, toolUse.input);
        return { ...toolUse.input, gateFailed: false, latencyMs };
    } catch (err) {
        const latencyMs = Date.now() - startedAt;
        console.warn(`[intentGate] fallo tras ${latencyMs}ms, sigue fail-open:`, err.message);
        return { ...FAIL_OPEN_RESULT, latencyMs };
    }
}

/**
 * Construye el addendum de prompt para ESTE turno solamente -- nunca toca
 * el customPrompt persistido ni el pipeline del Prompt Wizard.
 */
function buildTurnAddendum(gateResult) {
    if (!gateResult || !gateResult.pregunta_precio_o_catalogo) return '';
    return PRICE_CATALOG_ADDENDUM;
}

module.exports = {
    classifyAndGate,
    buildTurnAddendum,
    PRICE_CATALOG_ADDENDUM,
};

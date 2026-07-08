const SALES_INTENT_TERMS = [
    // Compra directa
    'comprar', 'precio', 'costo', 'cotizacion', 'cotizar', 'presupuesto', 'pagar', 'pago', 'tarjeta',
    'plan', 'suscripcion', 'agendar', 'cita', 'quiero', 'info', 'contacto', 'demo', 'contratar',
    // Urgencia / dolor
    'urgente', 'urgencia', 'necesito ya', 'cuanto antes', 'hoy mismo', 'lo antes posible',
    'rapido', 'rapida', 'inmediato', 'inmediata', 'enseguida', 'ahora mismo', 'ya mismo',
    'necesito', 'necesitamos', 'me urge', 'nos urge', 'emergencia',
    // Dolor / problema de negocio
    'perdiendo', 'perdemos', 'no puedo', 'no podemos', 'me esta costando', 'nos esta costando',
    'sin respuesta', 'clientes esperando', 'se nos van', 'me preocupa', 'preocupado',
    'no damos abasto', 'desbordados', 'saturados', 'sin tiempo',
    // Intención de avanzar
    'cuando podemos', 'cuando pueden', 'disponible', 'me interesa', 'nos interesa',
    'quiero saber', 'quiero ver', 'como funciona', 'cuanto sale', 'que incluye',
    'me mandas', 'mandame', 'enviame', 'necesito mas info', 'mas informacion'
];
const SUPPORT_INTENT_TERMS = [
    'ayuda', 'soporte', 'problema', 'error', 'falla', 'no funciona', 'asesor', 'reclamo',
    'devolucion', 'reembolso', 'incidente', 'queja', 'roto', 'caido', 'no responde',
    'bug', 'fallo', 'cancelar', 'cancelacion', 'baja'
];

const normalizeIntentText = (text = '') => String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const hasIntentTerm = (normalizedText, terms = []) => terms.some(term => normalizedText.includes(term));

const classifyInboundIntent = (text = '') => {
    const normalized = normalizeIntentText(text);
    if (!normalized) return 'otros';
    if (hasIntentTerm(normalized, SALES_INTENT_TERMS)) return 'ventas';
    if (hasIntentTerm(normalized, SUPPORT_INTENT_TERMS)) return 'soporte';
    return 'otros';
};

module.exports = {
    SALES_INTENT_TERMS,
    SUPPORT_INTENT_TERMS,
    normalizeIntentText,
    hasIntentTerm,
    classifyInboundIntent
};

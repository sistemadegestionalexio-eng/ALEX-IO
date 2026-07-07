/**
 * scoringService.js
 * Lead scoring numérico para ALEX IO v5
 * Devuelve un score 0-100 basado en señales de la conversación.
 */

const URGENCY_TERMS = [
    'urgente', 'urgencia', 'ya mismo', 'ahora mismo', 'hoy mismo', 'cuanto antes',
    'lo antes posible', 'inmediato', 'emergencia', 'me urge', 'nos urge', 'enseguida'
];

const PAIN_TERMS = [
    'perdiendo', 'perdemos', 'no puedo', 'no podemos', 'me esta costando',
    'clientes esperando', 'se nos van', 'preocupado', 'no damos abasto',
    'desbordados', 'saturados', 'sin tiempo', 'sin respuesta', 'me preocupa'
];

const FRUSTRATION_TERMS = [
    'harto', 'cansado', 'no entiendo', 'pesimo', 'horrible', 'estafa', 
    'no sirve', 'malo', 'malisimo', 'inutil', 'basura', 'estafadores',
    'me voy', 'quiero cancelar', 'dar de baja', 'decepcion', 'decepcionado',
    'nadie responde', 'humano', 'persona real', 'hablar con alguien',
    'quiero un asesor', 'me rindo', 'es una broma', 'que falta de respeto',
    'no ayudan', 'solucion ya'
];

const HIGH_INTENT_TERMS = [
    'comprar', 'contratar', 'pagar', 'agendar', 'quiero empezar', 'listo para',
    'cuando podemos', 'me interesa', 'nos interesa', 'cuanto sale', 'precio'
];

const MEDIUM_INTENT_TERMS = [
    'cotizar', 'presupuesto', 'demo', 'info', 'como funciona', 'que incluye',
    'planes', 'plan', 'suscripcion', 'quiero ver', 'mandame'
];

const DATA_TERMS = [
    '@', 'gmail', 'hotmail', 'yahoo', 'outlook',
    'mi nombre es', 'me llamo', 'soy ', 'mi empresa', 'trabajo en'
];

const normalize = (text = '') => String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Scores a lead conversation from 0 to 100.
 * @param {Array} history - Array of {role, content} messages
 * @param {string} temperature - 'COLD' | 'WARM' | 'HOT' from extractLeadInfo
 * @param {Object} customCriteria - { keywords: string[], questions: string[] } from bot_configs
 * @returns {{ score: number, signals: string[], grade: string }}
 */
function scoreLead(history = [], temperature = 'COLD', customCriteria = null) {
    let score = 0;
    const signals = [];

    // Base score from temperature
    const tempBase = { HOT: 60, WARM: 30, COLD: 5 };
    score += tempBase[temperature] || 5;
    if (temperature !== 'COLD') signals.push(`temp:${temperature}`);

    // Analyze user messages only
    const userMessages = history
        .filter(h => h.role === 'user')
        .map(h => normalize(h.content || h.text || ''));

    const fullText = userMessages.join(' ');

    // +15 urgency signal
    if (URGENCY_TERMS.some(t => fullText.includes(t))) {
        score += 15;
        signals.push('urgencia_detectada');
    }

    // +10 pain signal
    if (PAIN_TERMS.some(t => fullText.includes(t))) {
        score += 10;
        signals.push('dolor_detectado');
    }

    // +10 high intent
    if (HIGH_INTENT_TERMS.some(t => fullText.includes(t))) {
        score += 10;
        signals.push('intencion_alta');
    }

    // +5 medium intent
    if (MEDIUM_INTENT_TERMS.some(t => fullText.includes(t))) {
        score += 5;
        signals.push('intencion_media');
    }

    // +5 personal data shared
    if (DATA_TERMS.some(t => fullText.includes(t))) {
        score += 5;
        signals.push('datos_personales');
    }

    // +2 per message (engagement) up to +10
    const engagementBonus = Math.min(userMessages.length * 2, 10);
    score += engagementBonus;
    if (engagementBonus > 4) signals.push('engagement_alto');

    // +15 custom criteria bonus (if matched)
    if (customCriteria && Array.isArray(customCriteria.keywords) && customCriteria.keywords.length > 0) {
        const normalizedCustomTerms = customCriteria.keywords.map(k => normalize(k));
        if (normalizedCustomTerms.some(t => fullText.includes(t))) {
            score += 15;
            signals.push('criterio_personalizado_tenant');
        }
    }

    // Cap at 100
    score = Math.min(score, 100);

    // Grade
    const grade = score >= 80 ? 'A' : score >= 60 ? 'B' : score >= 40 ? 'C' : score >= 20 ? 'D' : 'F';

    return { score, signals, grade };
}

/**
 * Radar de Sentimiento (Alarma Antifugas).
 * Analiza el texto para detectar frustración o enojo extremo.
 * @param {string} text - Último mensaje del usuario
 * @returns {boolean} - true si está frustrado
 */
function detectFrustration(text = '') {
    const norm = normalize(text);
    return FRUSTRATION_TERMS.some(t => norm.includes(t));
}

module.exports = { scoreLead, detectFrustration };

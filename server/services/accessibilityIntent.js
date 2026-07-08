const { normalizeIntentText, hasIntentTerm } = require('./intentClassifier');

// Frases explícitas que un usuario puede escribir para declarar su propia
// necesidad de accesibilidad, en vez de depender solo de la inferencia por
// patrones de escritura (typos, mensajes cortos, etc.) que hace
// inclusiveProfileService.js. Intencionalmente explícitas para evitar falsos
// positivos en conversación normal.
const DEAF_TERMS = [
    'soy sordo', 'soy sorda', 'soy sordomudo', 'soy sordomuda',
    'tengo problemas de audicion', 'tengo problemas auditivos',
    'no puedo escuchar', 'no puedo oir', 'no oigo bien', 'no escucho bien',
    'no me mandes audios', 'no me mandes notas de voz', 'no manden audios',
    'modo solo texto', 'prefiero solo texto', 'solo texto por favor'
];

const SPEECH_DIFFICULTY_TERMS = [
    'no puedo hablar', 'tengo dificultad para hablar', 'tengo problemas del habla',
    'no puedo grabar audios', 'prefiero escribir', 'solo puedo escribir'
];

const RESET_TERMS = [
    'modo normal', 'quitar modo accesible', 'ya no necesito eso', 'volver a la normalidad'
];

/**
 * Devuelve el profileType a activar si el texto contiene una declaración
 * explícita de accesibilidad, o null si no aplica.
 */
function detectExplicitAccessibilityIntent(text = '') {
    const normalized = normalizeIntentText(text);
    if (!normalized) return null;
    if (hasIntentTerm(normalized, DEAF_TERMS)) return 'deaf_or_hard_of_hearing';
    if (hasIntentTerm(normalized, SPEECH_DIFFICULTY_TERMS)) return 'speech_difficulty';
    if (hasIntentTerm(normalized, RESET_TERMS)) return 'standard';
    return null;
}

const CONFIRMATION_MESSAGES = {
    deaf_or_hard_of_hearing: 'Listo 👍 A partir de ahora te voy a responder siempre por escrito, nunca con notas de voz.',
    speech_difficulty: 'Listo 👍 Vamos a seguir por texto y te voy a dar opciones rápidas para que no tengas que escribir de más.',
    standard: 'Listo, volví al modo normal de respuestas.'
};

module.exports = {
    detectExplicitAccessibilityIntent,
    CONFIRMATION_MESSAGES,
    DEAF_TERMS,
    SPEECH_DIFFICULTY_TERMS,
    RESET_TERMS
};

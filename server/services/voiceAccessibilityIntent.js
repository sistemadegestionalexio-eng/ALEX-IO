/**
 * server/services/voiceAccessibilityIntent.js
 *
 * Fase E del dialer (ver plan) -- detección de accesibilidad específica
 * de una LLAMADA de voz, hermano de accessibilityIntent.js (que es
 * texto-orientado, para chat, donde el canal alternativo es texto -- no
 * tiene sentido en una llamada, donde el canal ES audio). Acá las señales
 * reales son otras: pedir que se repita, pedir que hable más despacio o
 * más fuerte, no entender. Se aplica sobre CADA transcripción de
 * `frame.prompt` en telnyxConversationRelayService.js/el WS del dialer --
 * aplica a ambos guiones (ventas y cobranzas), sin costo extra de
 * aplicarlo a los dos.
 */
const { normalizeIntentText, hasIntentTerm } = require('./intentClassifier');

const SLOW_DOWN_TERMS = [
    'hable mas despacio', 'habla mas despacio', 'mas despacio por favor',
    'no te escucho bien', 'no lo escucho bien', 'no escucho bien',
    'puede repetir', 'podes repetir', 'puede repetirlo', 'repetime eso',
    'no entendi', 'no entiendo bien', 'que dijo', 'como dijo',
    'hable mas fuerte', 'habla mas fuerte', 'mas alto por favor'
];

/**
 * Devuelve `true` si la transcripción contiene una señal real de
 * dificultad para seguir la llamada -- el caller debe simplificar el
 * siguiente turno (oraciones cortas, repetir el dato clave al final).
 */
function detectVoiceAccessibilitySignal(transcript = '') {
    const normalized = normalizeIntentText(transcript);
    if (!normalized) return false;
    return hasIntentTerm(normalized, SLOW_DOWN_TERMS);
}

const ACCESSIBILITY_INSTRUCTION = 'IMPORTANTE: la persona pidió que hables más despacio/simple o no entendió bien -- usá oraciones cortas, vocabulario simple, y repetí el dato más importante al final de tu respuesta.';

module.exports = { detectVoiceAccessibilitySignal, ACCESSIBILITY_INSTRUCTION, SLOW_DOWN_TERMS };

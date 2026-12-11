// Guardia de salida -- item 5 de docs/PENDIENTES-ALEXIO.md ("el bot no debe
// pedir teléfono/correo: riesgo de ban del número"). Ese ítem es una regla de
// PROMPT (va en el texto que genera el Prompt Wizard), no algo que se pueda
// clasificar del lado del mensaje ENTRANTE -- por eso no vive en
// intentGate.js. Esto es una red de seguridad determinística sobre lo que el
// bot está por mandar, justo antes de enviarlo: sin LLM, sin latencia extra,
// para no depender únicamente de que el prompt generado lo respete siempre.
//
// Deliberadamente conservador: por regex, no por modelo. Un falso negativo acá
// (no detecta un pedido de contacto) dura hasta que se vea en una conversación
// real; un falso positivo (corta una frase que no lo era) rompe una respuesta
// válida. Se prioriza no romper respuestas válidas: solo actúa sobre
// oraciones que piden explícitamente un dato de contacto, no sobre cualquier
// mención de "número" o "correo" (ej. "tu número de pedido" no debe disparar).

const CONTACT_REQUEST_PATTERN = new RegExp(
    '\\b(' +
        'pasame|pas[áa]me|compart[íi]me|comparteme|dejame|déjame|decime|dime|' +
        'mandame|mándame|envi[áa]me|facilit[áa]me|me\\s+(compart[íi]s|pas[áa]s|mand[áa]s|envi[áa]s|dej[áa]s)|' +
        'podr[íi]as?\\s+(pasarme|compartirme|darme|enviarme)' +
    ')\\b[^.!?\\n]{0,40}\\b(' +
        'tu\\s+(n[uú]mero|tel[ée]fono|celular|whatsapp|correo|email|mail)|' +
        'n[uú]mero\\s+de\\s+(tel[ée]fono|celular|contacto)|' +
        'direcci[óo]n\\s+de\\s+(correo|email)' +
    ')\\b',
    'iu'
);

// Oraciones completas, separadas por los delimitadores típicos de cierre.
function splitSentences(text) {
    return text.split(/(?<=[.!?\n])\s*/).filter(Boolean);
}

/**
 * Revisa la respuesta del bot y elimina cualquier oración que le pida al
 * cliente un dato de contacto. Devuelve { text, stripped } -- `stripped` es
 * true si se sacó algo, para poder loguearlo/alertarlo.
 */
function stripContactRequest(responseText) {
    const text = String(responseText || '');
    if (!text.trim()) return { text, stripped: false };

    const sentences = splitSentences(text);
    const kept = sentences.filter((sentence) => !CONTACT_REQUEST_PATTERN.test(sentence));

    if (kept.length === sentences.length) return { text, stripped: false };

    const cleaned = kept.join(' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) {
        // La respuesta entera era el pedido de contacto -- no se puede dejar
        // al cliente sin nada: mismo tono de fallback que ya usa whatsappSaas.js.
        return {
            text: '¡Contame! ¿En qué te puedo ayudar?',
            stripped: true,
        };
    }
    return { text: cleaned, stripped: true };
}

module.exports = { stripContactRequest, CONTACT_REQUEST_PATTERN };

/**
 * Prompt único de traducción de ALEX IO — función pura, sin dependencias.
 *
 * Vive acá y no en services/alexBrain.js porque ese módulo importa redis,
 * openai y el adapter de WhatsApp: un test que lo requiera pasa pero el
 * proceso NO termina, y `npm test` se cuelga sin imprimir el resumen. Un
 * string no necesita nada de eso.
 *
 * El 24 nov 2026 el fallback usaba otro prompt, sin la condición:
 * "Traduce de forma natural a 'es'. Devuelve SOLO la traducción."
 * Un mensaje que YA estaba en español se "traducía" a portugués -- y como
 * Gemini llevaba horas sin cuota, el fallback era el único camino vivo.
 * Los dos caminos tienen que usar este mismo prompt.
 */
function buildTranslationPrompt(targetLang) {
    return `Analiza el texto. Si ya está en idioma '${targetLang}', devuélvelo exacto, sin cambios. Si está en otro idioma, tradúcelo de forma natural a '${targetLang}'. Devuelve SOLO el resultado, sin explicaciones, comillas ni prefijos.`;
}

module.exports = { buildTranslationPrompt };

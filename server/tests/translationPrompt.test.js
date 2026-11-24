/**
 * Prompt de traducción de ALEX IO.
 *
 * El bug del 24 nov: había DOS prompts para el mismo paso. El del camino
 * rápido condicionaba ("si ya está en 'es', devolvelo exacto"), el del
 * fallback NO -- decía "Traduce a 'es'" a secas. Un mensaje que ya estaba en
 * español se "traducía" a portugués, y como Gemini llevaba horas sin cuota
 * el fallback era el único camino vivo.
 *
 * El test fija la condición. Si alguien la borra, falla acá y no en WhatsApp.
 */
const test = require('node:test');
const assert = require('node:assert');
const { buildTranslationPrompt } = require('../utils/translationPrompt');

test('el prompt CONDICIONA: si ya está en el idioma, devolver exacto', () => {
    const prompt = buildTranslationPrompt('es');
    assert.match(prompt, /Si ya está en idioma 'es'/i);
    assert.match(prompt, /devuélvelo exacto/i);
});

test('el prompt no obliga a traducir siempre (la forma que causó el bug)', () => {
    const prompt = buildTranslationPrompt('es');
    // La forma vieja del fallback era esta, sin condición alguna.
    assert.notStrictEqual(prompt, "Traduce de forma natural a 'es'. Devuelve SOLO la traducción.");
    assert.doesNotMatch(prompt, /^Traduce de forma natural a '[a-z]{2}'\.$/i);
});

test('respeta el idioma destino que le pasan', () => {
    assert.match(buildTranslationPrompt('pt'), /'pt'/);
    assert.match(buildTranslationPrompt('en'), /'en'/);
});

test('pide solo el resultado, sin adornos', () => {
    const prompt = buildTranslationPrompt('es');
    assert.match(prompt, /SOLO el resultado/i);
    assert.match(prompt, /sin explicaciones/i);
});

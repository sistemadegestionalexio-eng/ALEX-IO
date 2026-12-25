const fs = require('fs');
const axios = require('axios');
const { createClient } = require("@deepgram/sdk");
const { MODELS, DEFAULT_DEEPGRAM_VOICE } = require('../../config/aiModels');

const deepgram = createClient(process.env.DEEPGRAM_API_KEY || 'placeholder');

const transcribeWithDeepgram = async (audioPath, language) => {
    try {
        // Deepgram expects a buffer or stream
        const audioFile = fs.readFileSync(audioPath);

        const options = {
            // 23 dic 2026: nova-2 -> nova-3 (más barato) vía
            // MODELS.DEEPGRAM_STT en vez de hardcodeado, mismo criterio
            // que el resto de config/aiModels.js.
            model: MODELS.DEEPGRAM_STT,
            smart_format: true,
        };
        // 23 dic 2026: si no se pasa `language` (ej. el caller real de
        // alexBrain.js's transcribeAudio(), que antes dejaba que Whisper
        // detectara el idioma solo, sin pasarle `language`), se usa
        // detect_language en vez de forzar un idioma fijo -- mismo
        // comportamiento que tenía Whisper acá.
        if (language) {
            options.language = language; // e.g. "es"
        } else {
            options.detect_language = true;
        }

        const { result, error } = await deepgram.listen.prerecorded.transcribeFile(
            audioFile,
            options
        );

        if (error) throw error;

        // Return just the transcript text
        return result.results.channels[0].alternatives[0].transcript;

    } catch (error) {
        console.error("Deepgram Error:", error);
        throw error;
    }
};

const DEEPGRAM_KEY = (process.env.DEEPGRAM_API_KEY || '').trim();
// Límite real documentado por Deepgram (developers.deepgram.com/reference/
// text-to-speech-api): 2000 caracteres por request REST, HTTP 413 si se pasa.
// OpenAI tts-1 dejaba hasta ~4096 -- los callers que migran desde ahí deben
// recortar a este límite, más chico, antes de llamar acá.
const DEEPGRAM_TTS_CHAR_LIMIT = 2000;

/**
 * Sintetiza voz con Deepgram Aura-2, vía POST /v1/speak.
 * 23 dic 2026 -- reemplaza tts-1/gpt-4o-mini-tts (OpenAI los retira
 * 06/01/2027). `voiceId` es un ID real de voz Aura-2 (ej. 'aura-2-zeus-en'),
 * no un nombre de voz de OpenAI -- los callers que vengan de un
 * `botConfig.voice`/`bot.voice` con nombre de OpenAI ('onyx', 'nova', etc.)
 * deben traducirlo primero con OPENAI_TO_DEEPGRAM_VOICE (config/aiModels.js).
 * Devuelve el buffer de audio mp3 directo. Tira excepción si falla.
 */
async function synthesizeWithDeepgram(text, voiceId = DEFAULT_DEEPGRAM_VOICE) {
    if (!DEEPGRAM_KEY) throw new Error('DEEPGRAM_KEY_NOT_CONFIGURED');
    const clippedText = String(text || '').slice(0, DEEPGRAM_TTS_CHAR_LIMIT);
    if (!clippedText) throw new Error('DEEPGRAM_TTS_EMPTY_TEXT');
    const res = await axios.post(
        `https://api.deepgram.com/v1/speak?model=${encodeURIComponent(voiceId)}&encoding=mp3&sample_rate=22050&bit_rate=48000`,
        { text: clippedText },
        {
            headers: { Authorization: `Token ${DEEPGRAM_KEY}`, 'Content-Type': 'application/json' },
            responseType: 'arraybuffer',
            timeout: 20000
        }
    );
    return Buffer.from(res.data);
}

module.exports = { transcribeWithDeepgram, synthesizeWithDeepgram, DEEPGRAM_TTS_CHAR_LIMIT };

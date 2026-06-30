const fs = require('fs');
const path = require('path');
const commonPhrases = require('../data/commonPhrases.json');

const AUDIO_CACHE_DIR = path.join(__dirname, '../cache_audio');

// Ensure cache dir exists
if (!fs.existsSync(AUDIO_CACHE_DIR)) {
    fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
}

class SmartCache {

    /**
     * Normalizes text for cache lookup (lowercase, remove punctuation)
     */
    normalize(text) {
        return text.toLowerCase().replace(/[¿?¡!.,]/g, '').trim();
    }

    /**
     * Generates a unique filename for the audio cache based on context
     */
    getCacheKey(text, sourceLang, targetLang, previousContext = '') {
        const crypto = require('crypto');
        const isAmbiguous = text.trim().split(' ').length <= 3;
        const contextHash = isAmbiguous && previousContext
            ? crypto.createHash('md5').update(previousContext.slice(-100)).digest('hex').slice(0, 8)
            : '';
            
        // Aseguramos que sea seguro para el sistema de archivos (Windows no permite ':')
        const safeText = text.toLowerCase().trim().replace(/[^a-z0-9]/gi, '_').substring(0, 50);
        return `tr_${sourceLang}_${targetLang}_${contextHash}_${safeText}`;
    }

    /**
     * Checks if we have a hardcoded common translation
     */
    checkCommon(text, fromLang, toLang) {
        const norm = this.normalize(text);
        if (commonPhrases[fromLang] && commonPhrases[fromLang][norm]) {
            const translation = commonPhrases[fromLang][norm];
            // Check specific target lang
            if (typeof translation === 'object') {
                return translation[toLang]; // Might be undefined
            }
            return translation; // Should be object structure above, but just in case
        }
        return null;
    }

    /**
     * Checks if valid audio exists on disk
     */
    getAudio(text, sourceLang, targetLang, previousContext = '') {
        const key = this.getCacheKey(text, sourceLang, targetLang, previousContext);
        const filePath = path.join(AUDIO_CACHE_DIR, `${key}.mp3`);

        if (fs.existsSync(filePath)) {
            console.log(`[SMART-CACHE] Hit Audio: ${key}`);
            return fs.readFileSync(filePath).toString('base64');
        }
        return null;
    }

    /**
     * Saves generated audio to disk
     */
    saveAudio(text, sourceLang, targetLang, audioBuffer, previousContext = '') {
        try {
            const key = this.getCacheKey(text, sourceLang, targetLang, previousContext);
            const filePath = path.join(AUDIO_CACHE_DIR, `${key}.mp3`);
            fs.writeFileSync(filePath, audioBuffer);
            console.log(`[SMART-CACHE] Saved Audio: ${key}`);
        } catch (e) {
            console.error("Cache Save Error", e);
        }
    }
}

module.exports = new SmartCache();

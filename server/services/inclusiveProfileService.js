/**
 * inclusiveProfileService.js — Motor de detección de perfil de accesibilidad
 * 
 * Analiza señales de conversación para detectar automáticamente si el usuario
 * necesita adaptaciones sin preguntarle directamente.
 * 
 * SEÑALES QUE DETECTAMOS:
 * - Velocidad de escritura: pausas largas entre mensajes
 * - Longitud: mensajes consistentemente de 1-5 palabras
 * - Typos: errores de dedo gordo en táctil (artritis)
 * - Patrones: respuestas de sí/no exclusivamente
 */

const { supabase } = require('./supabaseClient');

// Cache en memoria como fallback si la base de datos no está disponible
const memoryCache = new Map();

// Umbrales de detección (ajustables)
const THRESHOLDS = {
    MIN_MESSAGES_TO_ANALYZE: 3,       // analizar después de 3 mensajes
    SHORT_MESSAGE_RATE: 0.7,           // 70%+ mensajes cortos (< 15 chars)
    HIGH_TYPO_RATE: 0.3,               // 30%+ de mensajes con typos comunes
    SLOW_RESPONSE_SEC: 45,             // más de 45s entre mensajes
    CONFIDENCE_TO_ACTIVATE: 0.65,      // 65% de confianza para activar modo
};

// Detectar typos típicos de artritis/dedo gordo
function detectTypos(text) {
    const commonTypoPatterns = [
        /(.)\1{2,}/,           // letras repetidas (sssi, parraa)
        /[a-z]{1}[A-Z]/,      // mayúscula en medio (hOla)
        / {2,}/,               // espacios dobles
        /[.,!?]{2,}/,         // puntuación repetida
    ];
    const matches = commonTypoPatterns.filter(p => p.test(text)).length;
    return matches / commonTypoPatterns.length;
}

// Calcular score de "perfil senior dual"
function calculateSeniorScore(signals) {
    let score = 0;
    let factors = 0;

    // Factor 1: Mensajes cortos (peso: 30%)
    const shortRate = signals.short_message_rate || 0;
    if (shortRate > THRESHOLDS.SHORT_MESSAGE_RATE) {
        score += 0.30;
    } else if (shortRate > 0.5) {
        score += 0.15;
    }
    factors++;

    // Factor 2: Typos frecuentes (peso: 25%)
    const typoRate = signals.typo_rate || 0;
    if (typoRate > THRESHOLDS.HIGH_TYPO_RATE) {
        score += 0.25;
    } else if (typoRate > 0.15) {
        score += 0.12;
    }
    factors++;

    // Factor 3: Respuestas lentas (peso: 25%)
    const responseSec = signals.avg_response_time_sec || 0;
    if (responseSec > THRESHOLDS.SLOW_RESPONSE_SEC) {
        score += 0.25;
    } else if (responseSec > 25) {
        score += 0.12;
    }
    factors++;

    // Factor 4: Solo sí/no (peso: 20%)
    const yesNoRate = signals.yesNoRate || 0;
    if (yesNoRate > 0.6) {
        score += 0.20;
    } else if (yesNoRate > 0.4) {
        score += 0.10;
    }
    factors++;

    return Math.min(score, 1.0);
}

// Determinar configuración según score
function buildProfileConfig(score, signals) {
    if (score < THRESHOLDS.CONFIDENCE_TO_ACTIVATE) {
        return { profile_type: 'standard', detection_confidence: score };
    }

    // Perfil senior dual activado
    const config = {
        profile_type:          'senior_dual',
        detection_confidence:  score,
        font_size_multiplier:  1.6,      // texto 60% más grande
        high_contrast:         true,
        max_message_length:    180,       // respuestas muy cortas
        quick_replies_only:    signals.yesNoRate > 0.6, // solo botones si solo responde sí/no
        simplified_language:   true,
        avatar_sign_language:  false,     // Hand Talk: activar si el tenant lo tiene
        audio_first:           false,     // no activar TTS (tienen baja audición)
    };

    return config;
}

// Función principal: analizar un mensaje y actualizar el perfil
async function analyzeAndUpdateProfile({
    userIdentifier,
    tenantId,
    message,
    responseTimeSec = 0,
    previousMessages = []
}) {
    if (!userIdentifier || !tenantId) return null;
    const cacheKey = `${userIdentifier}:${tenantId}`;

    // Obtener o crear perfil existente
    let profile = null;

    if (supabase) {
        try {
            const { data, error } = await supabase
                .from('user_accessibility_profiles')
                .select('*')
                .eq('user_identifier', userIdentifier)
                .eq('tenant_id', tenantId)
                .single();
            if (!error && data) {
                profile = data;
            }
        } catch (e) {
            // Fallar silenciosamente
        }
    }

    // Fallback al cache en memoria
    if (!profile) {
        profile = memoryCache.get(cacheKey) || null;
    }

    if (!profile) {
        profile = {
            user_identifier: userIdentifier,
            tenant_id: tenantId,
            messages_analyzed: 0,
            avg_message_length: 0,
            avg_response_time_sec: 0,
            typo_rate: 0,
            short_message_rate: 0,
            profile_type: 'standard',
            detection_confidence: 0,
        };
    }

    // Si fue configurado manualmente, no sobreescribir
    if (profile.manually_set) return profile;

    // Calcular señales del mensaje actual
    const msgLength = message.trim().length;
    const isShort   = msgLength < 15;
    const typoScore = detectTypos(message);
    const yesNoWords = ['si', 'sí', 'no', 'ok', 'dale', 'bueno', 'claro', 'bien'];
    const isYesNo = yesNoWords.some(w => message.trim().toLowerCase() === w);

    // Acumular estadísticas (media móvil)
    const n = (profile.messages_analyzed || 0) + 1;
    const updatedProfile = {
        ...profile,
        messages_analyzed:     n,
        avg_message_length:    (((profile.avg_message_length || 0) * (n-1)) + msgLength) / n,
        avg_response_time_sec: (((profile.avg_response_time_sec || 0) * (n-1)) + responseTimeSec) / n,
        typo_rate:             (((profile.typo_rate || 0) * (n-1)) + typoScore) / n,
        short_message_rate:    (((profile.short_message_rate || 0) * (n-1)) + (isShort ? 1 : 0)) / n,
    };

    // Calcular yes/no rate
    const yesNoCount = previousMessages
        .concat([message])
        .filter(m => yesNoWords.some(w => m.trim().toLowerCase() === w)).length;
    const yesNoRate = yesNoCount / Math.max(n, 1);

    // Solo activar detección después de N mensajes
    if (n >= THRESHOLDS.MIN_MESSAGES_TO_ANALYZE) {
        const score  = calculateSeniorScore({ ...updatedProfile, yesNoRate });
        const config = buildProfileConfig(score, { ...updatedProfile, yesNoRate });

        Object.assign(updatedProfile, config);

        if (config.profile_type === 'senior_dual') {
            console.log(`♿ [Inclusive] Perfil senior_dual activado para ${userIdentifier} (confianza: ${(score*100).toFixed(0)}%)`);
        }
    }

    updatedProfile.updated_at = new Date().toISOString();

    // Guardar en cache en memoria
    memoryCache.set(cacheKey, updatedProfile);

    // Guardar en Supabase (upsert)
    if (supabase) {
        try {
            await supabase
                .from('user_accessibility_profiles')
                .upsert(updatedProfile, { onConflict: 'user_identifier,tenant_id' });
        } catch (err) {
            // Ignorar error de tabla no existente
        }
    }

    return updatedProfile;
}

// Obtener perfil para adaptar respuesta
async function getProfile(userIdentifier, tenantId) {
    const cacheKey = `${userIdentifier}:${tenantId}`;
    
    if (supabase) {
        try {
            const { data, error } = await supabase
                .from('user_accessibility_profiles')
                .select('*')
                .eq('user_identifier', userIdentifier)
                .eq('tenant_id', tenantId)
                .single();
            if (!error && data) return data;
        } catch (e) {
            // Fallar silenciosamente
        }
    }

    // Fallback a memoria
    return memoryCache.get(cacheKey) || { profile_type: 'standard' };
}

// Adaptar una respuesta de IA según el perfil del usuario
function adaptResponse(text, profile) {
    if (!profile || profile.profile_type === 'standard') return { text };

    let adapted = text;

    // 1. Acortar respuestas
    if (profile.max_message_length && adapted.length > profile.max_message_length) {
        // Cortar en el último punto antes del límite
        const cutPoint = adapted.lastIndexOf('.', profile.max_message_length);
        adapted = cutPoint > 50
            ? adapted.substring(0, cutPoint + 1)
            : adapted.substring(0, profile.max_message_length) + '...';
    }

    // 2. Simplificar lenguaje (frases cortas)
    if (profile.simplified_language) {
        adapted = adapted
            .replace(/\. /g, '.\n\n')  // un párrafo por oración
            .replace(/,([^,]{60,}),/g, '.') // eliminar oraciones largas entre comas
            .trim();
    }

    // 3. Generar quick replies si corresponde
    let quickReplies = [];
    if (profile.quick_replies_only || adapted.includes('?')) {
        // Detectar si la respuesta hace una pregunta y sugerir opciones
        if (/¿?(si|no|quiere|desea|prefiere|necesita)/i.test(adapted)) {
            quickReplies = ['✅ Sí', '❌ No', '🔄 Repetir'];
        }
    }

    // 4. Agregar emojis de apoyo visual para baja visión
    if (profile.high_contrast) {
        // Reemplazar negaciones con emoji visible
        adapted = adapted.replace(/\bno\b/gi, '❌ No');
        adapted = adapted.replace(/\bsí\b/gi, '✅ Sí');
    }

    return {
        text: adapted,
        quickReplies,
        accessibility: {
            fontSizeMultiplier: parseFloat(profile.font_size_multiplier) || 1.0,
            highContrast:       !!profile.high_contrast,
            profileType:        profile.profile_type,
        }
    };
}

module.exports = {
    analyzeAndUpdateProfile,
    getProfile,
    adaptResponse,
};

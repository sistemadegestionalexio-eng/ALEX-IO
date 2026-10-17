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

// Configuraciones para perfiles declarados explícitamente por el usuario
// (no inferidos por patrones de escritura, ver detectExplicitAccessibilityIntent).
// NOTA: "deaf_or_hard_of_hearing" bloquea el audio de salida porque el
// usuario mismo lo pidió — no porque el sistema pueda "detectar" audición
// real a partir de texto (eso no es técnicamente posible con los
// proveedores de IA usados acá, ver CLAUDE.md sección 20).
const EXPLICIT_PROFILE_CONFIGS = {
    deaf_or_hard_of_hearing: {
        profile_type:          'deaf_or_hard_of_hearing',
        detection_confidence:  1,
        font_size_multiplier:  1.0,
        high_contrast:         false,
        max_message_length:    null,     // no acortar, la persona lee bien
        quick_replies_only:    false,
        simplified_language:   false,
        avatar_sign_language:  false,
        audio_first:           false,    // nunca mandar nota de voz, pidió texto
    },
    speech_difficulty: {
        profile_type:          'speech_difficulty',
        detection_confidence:  1,
        font_size_multiplier:  1.0,
        high_contrast:         false,
        max_message_length:    null,
        quick_replies_only:    true,     // menos que tenga que escribir/hablar
        simplified_language:   true,
        avatar_sign_language:  false,
        audio_first:           false,    // no presionar con TTS que invite a "hablar" de vuelta
    },
    // 15 julio 2026: el dueño puede CONFIRMAR desde el CRM un senior_dual
    // que Alex Inclusive detectó solo por patrones de escritura (ver
    // buildProfileConfig) -- mismos valores que ese auto-detect, pero fijo
    // (manually_set) para que ya no se reevalúe con cada mensaje nuevo.
    senior_dual: {
        profile_type:          'senior_dual',
        detection_confidence:  1,
        font_size_multiplier:  1.6,
        high_contrast:         true,
        max_message_length:    180,
        quick_replies_only:    true,
        simplified_language:   true,
        avatar_sign_language:  false,
        audio_first:           false,
    }
};

// Determinar configuración según score
function buildProfileConfig(score, signals) {
    if (score < THRESHOLDS.CONFIDENCE_TO_ACTIVATE) {
        // 31 agosto 2026: bug real encontrado en producción (conversación de
        // prueba real, tenant "Dueño Whatspp") -- este objeto nunca seteaba
        // audio_first, así que la columna real (`user_accessibility_profiles.
        // audio_first BOOLEAN DEFAULT false`, sql/16_ACCESSIBILITY_UNIVERSAL.sql)
        // le aplicaba su DEFAULT `false` en el primer insert -- quedando
        // "false" para SIEMPRE en cualquier cliente normal (perfil standard,
        // sin ninguna necesidad real de accesibilidad) que pasara el umbral
        // de mensajes analizados. El chequeo de voz en whatsappSaas.js
        // (`accessProfile.audio_first !== false`) apagaba la nota de voz para
        // ese cliente de ahí en más, sin importar si mandaba audio o si el
        // bot tenía voz activada -- confirmado con evidencia real: un cliente
        // mandó una nota de voz real, Whisper la transcribió bien, pero el
        // log mostró "AI Result: true Audio: false" -- el flag nunca llegó a
        // intentar generar audio. Fix: standard SIEMPRE permite audio.
        return { profile_type: 'standard', detection_confidence: score, audio_first: true };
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
            audio_first: true, // ver nota en buildProfileConfig -- nunca dejar sin setear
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

// Fijar un perfil de accesibilidad de forma explícita (el usuario lo pidió
// directamente, ej. "soy sordo", en vez de inferirlo por patrones de
// escritura). Marca manually_set para que analyzeAndUpdateProfile no lo
// sobreescriba después con su propia inferencia.
async function setManualProfile(userIdentifier, tenantId, profileType) {
    const cacheKey = `${userIdentifier}:${tenantId}`;

    const baseConfig = profileType === 'standard'
        ? { profile_type: 'standard', detection_confidence: 1, audio_first: true } // ver nota en buildProfileConfig
        : EXPLICIT_PROFILE_CONFIGS[profileType];

    if (!baseConfig) {
        throw new Error(`Perfil de accesibilidad desconocido: ${profileType}`);
    }

    const profile = {
        user_identifier: userIdentifier,
        tenant_id: tenantId,
        messages_analyzed: 0,
        avg_message_length: 0,
        avg_response_time_sec: 0,
        typo_rate: 0,
        short_message_rate: 0,
        ...baseConfig,
        manually_set: profileType !== 'standard',
        updated_at: new Date().toISOString()
    };

    memoryCache.set(cacheKey, profile);

    if (supabase) {
        try {
            await supabase
                .from('user_accessibility_profiles')
                .upsert(profile, { onConflict: 'user_identifier,tenant_id' });
        } catch (err) {
            // Ignorar error de tabla no existente
        }
    }

    return profile;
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
        // 15 julio 2026: la línea de "eliminar oraciones largas entre comas"
        // en realidad BORRABA el contenido real entre las 2 comas (bug real,
        // ej. "Además, si querés más información sobre el tratamiento, avisame"
        // quedaba "Además. avisame", perdiendo info justo para la población
        // que esto debería ayudar). Sacada -- el párrafo-por-oración de abajo
        // ya cumple el objetivo de simplificar sin destruir contenido.
        adapted = adapted
            .replace(/\. /g, '.\n\n')  // un párrafo por oración
            .trim();
    }

    // 3. Generar quick replies si corresponde
    let quickReplies = [];
    if (profile.quick_replies_only || adapted.includes('?')) {
        // Detectar si la respuesta hace una pregunta y sugerir opciones.
        // 15 julio 2026: sin \b esto matcheaba "si"/"no" como substring
        // dentro de cualquier palabra ("sistema", "así", "asistencia",
        // "nosotros" activaban quick replies sin ninguna pregunta real).
        // 17 oct 2026: no cubría las conjugaciones voseo ya usadas en el
        // resto del proyecto (ej. "¿Querés que te agende el turno?" no
        // activaba los quick replies, solo "¿Quiere que le agende...?").
        if (/¿?\b(si|no|quiere|quer[ée]s|desea|dese[aá]s|prefiere|prefer[ií]s|necesita|necesit[aá]s)\b/i.test(adapted)) {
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
    setManualProfile,
};

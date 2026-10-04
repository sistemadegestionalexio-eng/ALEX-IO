/**
 * server/services/engineTutorTools.js
 *
 * Tools del producto "tutor" para la API motor (Etapa 2, ver plan en
 * elegant-pondering-babbage.md) -- clon de tutorTools.js, adaptado a
 * `student_ref` (seudónimo, sin tabla `students`) en vez de
 * `student_id` (UUID), mismo criterio ya aplicado a engineCoachTools.js
 * para el producto "coach".
 *
 * Misma simplificación deliberada que engineCoachTools.js: ninguna tool
 * pide student_id/lesson_id como parámetro del modelo -- el servidor ya
 * sabe quién es el alumno y en qué lección está (context.studentRef +
 * una consulta a engine_progress), nunca se confía en que el modelo
 * repita el ID correcto.
 */
const { getTenantDb } = require('../utils/tenantHelper');

function getEngineTutorToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'report_mistake',
                description: 'Registra un error REAL que cometió el alumno -- SIEMPRE que corrijas algo, usá esta tool en vez de (o además de) explicarlo solo en el texto, para que quede en su historial de errores.',
                parameters: {
                    type: 'object',
                    properties: {
                        mistake_type: { type: 'string', enum: ['grammar', 'vocab', 'other'] },
                        original_text: { type: 'string', description: 'Lo que escribió el alumno, tal cual' },
                        corrected_text: { type: 'string', description: 'La versión corregida' },
                        explanation: { type: 'string', description: 'Por qué estaba mal, en 1-2 frases simples' }
                    },
                    required: ['mistake_type', 'original_text', 'corrected_text', 'explanation']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'mark_lesson_complete',
                description: 'Marca la lección actual como completada y avanza al alumno a la siguiente. Usar solo cuando el alumno demostró manejar los objetivos de la lección actual.',
                parameters: { type: 'object', properties: {} }
            }
        }
    ];
}

/**
 * @param {object} context
 * @param {string} context.tenantId
 * @param {string} context.studentRef
 * @param {string} context.trackOrLanguage -- el código de idioma real ('en', 'de', 'fr', 'pt'...)
 */
async function getCurrentLesson(context) {
    const { tenantId, studentRef, trackOrLanguage } = context;
    const db = getTenantDb(tenantId);

    const { data: progress } = await db
        .from('engine_progress')
        .select('current_item_id, level_reached, completed_item_ids')
        .eq('product', 'tutor')
        .eq('student_ref', studentRef)
        .eq('track_or_language', trackOrLanguage)
        .maybeSingle();

    let lesson = null;
    if (progress?.current_item_id) {
        const { data } = await db.from('lessons').select('*').eq('id', progress.current_item_id).maybeSingle();
        lesson = data;
    }

    if (!lesson) {
        const { data } = await db.from('lessons').select('*').eq('language', trackOrLanguage).order('order_index', { ascending: true }).limit(1).maybeSingle();
        lesson = data;
    }

    if (!lesson) {
        return { error: 'no_lessons_found', message: `No hay lecciones cargadas para el idioma ${trackOrLanguage} todavía.` };
    }

    return {
        lesson_id: lesson.id,
        cefr_level: lesson.cefr_level,
        title: lesson.title,
        objectives: lesson.objectives,
        teaching_prompt_fragment: lesson.teaching_prompt_fragment,
        completed_lesson_ids: progress?.completed_item_ids || []
    };
}

async function executeEngineTutorTool(toolName, args, context) {
    const { tenantId, studentRef, trackOrLanguage } = context;
    const db = getTenantDb(tenantId);

    switch (toolName) {
        case 'report_mistake': {
            const current = await getCurrentLesson(context);
            if (current.error) return current;
            const { mistake_type, original_text, corrected_text, explanation } = args;
            const { error } = await db.from('engine_mistakes').insert({
                product: 'tutor', student_ref: studentRef, item_id: current.lesson_id,
                mistake_type, original_text, corrected_text, explanation
            });
            if (error) return { recorded: false, error: error.message };
            return { recorded: true, lesson_id: current.lesson_id, mistake_type, original_text, corrected_text, explanation };
        }

        case 'mark_lesson_complete': {
            const current = await getCurrentLesson(context);
            if (current.error) return current;
            const lessonId = current.lesson_id;

            const { data: currentLesson } = await db.from('lessons').select('*').eq('id', lessonId).maybeSingle();
            if (!currentLesson) return { advanced: false, error: 'lesson_not_found' };

            const { data: nextLesson } = await db
                .from('lessons')
                .select('*')
                .eq('language', currentLesson.language)
                .gt('order_index', currentLesson.order_index)
                .order('order_index', { ascending: true })
                .limit(1)
                .maybeSingle();

            const completedIds = Array.from(new Set([...(current.completed_lesson_ids || []), lessonId]));

            await db.from('engine_progress').upsert({
                product: 'tutor',
                student_ref: studentRef,
                track_or_language: trackOrLanguage,
                current_item_id: nextLesson ? nextLesson.id : lessonId,
                completed_item_ids: completedIds,
                level_reached: nextLesson ? nextLesson.cefr_level : currentLesson.cefr_level,
                updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,product,student_ref,track_or_language' });

            return nextLesson
                ? { advanced: true, next_lesson_id: nextLesson.id, next_lesson_title: nextLesson.title, next_cefr_level: nextLesson.cefr_level }
                : { advanced: false, message: 'Esta era la última lección disponible para este idioma -- no hay una siguiente cargada.' };
        }

        default:
            return { error: `tool desconocida: ${toolName}` };
    }
}

module.exports = { getEngineTutorToolDefinitions, executeEngineTutorTool, getCurrentLesson };

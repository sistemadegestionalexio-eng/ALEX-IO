/**
 * server/services/tutorTools.js
 *
 * Herramientas reales (OpenAI function calling) para el tenant "tutor de
 * idiomas" -- mismo patrón exacto que bookingTools.js/quoteTools.js: el
 * modelo nunca decide/inventa el avance de lección ni describe un error
 * solo en el texto del chat, todo pasa por una tool que escribe un valor
 * estructurado real en la base.
 *
 * Reusa getTenantDb() (utils/tenantHelper.js) -- fuerza tenant_id en
 * TODAS las queries automáticamente, mismo mecanismo ya usado por
 * bookingTools.js para no poder filtrarse entre tenants.
 */

const { getTenantDb } = require('../utils/tenantHelper');

function getTutorToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'get_current_lesson',
                description: 'Devuelve la lección REAL en la que está el alumno ahora mismo (nunca una futura). Usar al empezar la conversación o si no estás seguro de qué lección corresponde.',
                parameters: {
                    type: 'object',
                    properties: {
                        student_id: { type: 'string' },
                        language: { type: 'string', description: "Código de idioma: 'de', 'en', 'fr', o 'pt'" }
                    },
                    required: ['student_id', 'language']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'report_mistake',
                description: 'Registra un error REAL que cometió el alumno -- SIEMPRE que corrijas algo, usá esta tool en vez de (o además de) explicarlo solo en el texto, para que quede en su historial de errores.',
                parameters: {
                    type: 'object',
                    properties: {
                        student_id: { type: 'string' },
                        lesson_id: { type: 'string' },
                        mistake_type: { type: 'string', enum: ['grammar', 'vocab', 'other'] },
                        original_text: { type: 'string', description: 'Lo que escribió el alumno, tal cual' },
                        corrected_text: { type: 'string', description: 'La versión corregida' },
                        explanation: { type: 'string', description: 'Por qué estaba mal, en 1-2 frases simples' }
                    },
                    required: ['student_id', 'lesson_id', 'mistake_type', 'original_text', 'corrected_text', 'explanation']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'mark_lesson_complete',
                description: 'Marca la lección actual como completada y avanza al alumno a la siguiente. Usar solo cuando el alumno demostró manejar los objetivos de la lección actual -- nunca avanzar por decisión propia del modelo sin este chequeo real.',
                parameters: {
                    type: 'object',
                    properties: {
                        student_id: { type: 'string' },
                        lesson_id: { type: 'string', description: 'La lección que se está completando (la actual, no la próxima)' }
                    },
                    required: ['student_id', 'lesson_id']
                }
            }
        }
    ];
}

async function executeTutorTool(toolName, args, context) {
    const { tenantId } = context;
    const db = getTenantDb(tenantId);

    switch (toolName) {
        case 'get_current_lesson': {
            const { student_id, language } = args;
            const { data: progress } = await db
                .from('student_progress')
                .select('current_lesson_id, cefr_level_reached, completed_lesson_ids')
                .eq('student_id', student_id)
                .eq('language', language)
                .maybeSingle();

            let lesson = null;
            if (progress?.current_lesson_id) {
                const { data } = await db.from('lessons').select('*').eq('id', progress.current_lesson_id).maybeSingle();
                lesson = data;
            }

            if (!lesson) {
                // Sin progreso todavía -- primera lección real del idioma (order_index más bajo).
                const { data } = await db.from('lessons').select('*').eq('language', language).order('order_index', { ascending: true }).limit(1).maybeSingle();
                lesson = data;
            }

            if (!lesson) {
                return { error: 'no_lessons_found', message: `No hay lecciones cargadas para el idioma ${language} todavía.` };
            }

            return {
                lesson_id: lesson.id,
                cefr_level: lesson.cefr_level,
                title: lesson.title,
                objectives: lesson.objectives,
                teaching_prompt_fragment: lesson.teaching_prompt_fragment,
                completed_lesson_ids: progress?.completed_lesson_ids || []
            };
        }

        case 'report_mistake': {
            const { student_id, lesson_id, mistake_type, original_text, corrected_text, explanation } = args;
            const { error } = await db.from('student_mistakes').insert({
                student_id, lesson_id, mistake_type, original_text, corrected_text, explanation
            });
            if (error) return { recorded: false, error: error.message };
            return { recorded: true };
        }

        case 'mark_lesson_complete': {
            const { student_id, lesson_id } = args;
            const { data: currentLesson } = await db.from('lessons').select('*').eq('id', lesson_id).maybeSingle();
            if (!currentLesson) return { advanced: false, error: 'lesson_not_found' };

            const { data: nextLesson } = await db
                .from('lessons')
                .select('*')
                .eq('language', currentLesson.language)
                .gt('order_index', currentLesson.order_index)
                .order('order_index', { ascending: true })
                .limit(1)
                .maybeSingle();

            const { data: existing } = await db
                .from('student_progress')
                .select('completed_lesson_ids')
                .eq('student_id', student_id)
                .eq('language', currentLesson.language)
                .maybeSingle();

            const completedIds = Array.from(new Set([...(existing?.completed_lesson_ids || []), lesson_id]));

            await db.from('student_progress').upsert({
                student_id,
                language: currentLesson.language,
                current_lesson_id: nextLesson ? nextLesson.id : lesson_id,
                completed_lesson_ids: completedIds,
                cefr_level_reached: nextLesson ? nextLesson.cefr_level : currentLesson.cefr_level,
                updated_at: new Date().toISOString()
            }, { onConflict: 'student_id,tenant_id,language' });

            return nextLesson
                ? { advanced: true, next_lesson_id: nextLesson.id, next_lesson_title: nextLesson.title, next_cefr_level: nextLesson.cefr_level }
                : { advanced: false, message: 'Esta era la última lección disponible para este idioma -- no hay una siguiente cargada.' };
        }

        default:
            return { error: `tool desconocida: ${toolName}` };
    }
}

module.exports = { getTutorToolDefinitions, executeTutorTool };

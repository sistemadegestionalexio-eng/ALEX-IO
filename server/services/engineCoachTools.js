/**
 * server/services/engineCoachTools.js
 *
 * Tools del producto "coach" para la API motor (ver plan en
 * elegant-pondering-babbage.md) -- clon de interviewCoachTools.js,
 * adaptado a `student_ref` (seudónimo, sin tabla `students`) en vez de
 * `student_id` (UUID). Mismo principio de siempre: el modelo nunca
 * decide/inventa el avance de ronda, todo pasa por una tool que escribe
 * un valor estructurado real en la base.
 *
 * Simplificación real sobre el diseño original (interviewCoachTools.js):
 * acá NINGUNA tool pide round_id/student_id como parámetro del modelo --
 * el servidor ya sabe quién es el alumno y cuál es su ronda actual
 * (context.studentRef + una consulta a engine_progress), así que nunca
 * se confía en que el modelo repita el ID correcto. Mismo criterio ya
 * aplicado en el resto del proyecto: nunca confiar en el cliente/modelo
 * para identidad cuando el servidor ya la conoce.
 */
const { getTenantDb } = require('../utils/tenantHelper');

function getEngineCoachToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'report_mistake',
                description: 'Registra un error REAL de la respuesta del alumno (contenido débil, estructura confusa, comunicación poco clara) -- SIEMPRE que corrijas algo, usá esta tool en vez de (o además de) explicarlo solo en el texto.',
                parameters: {
                    type: 'object',
                    properties: {
                        mistake_type: { type: 'string', enum: ['content', 'structure', 'communication', 'other'] },
                        original_text: { type: 'string', description: 'Lo que respondió el alumno, tal cual' },
                        corrected_text: { type: 'string', description: 'Una versión mejorada de esa respuesta' },
                        explanation: { type: 'string', description: 'Por qué la respuesta original era débil, en 1-2 frases simples' }
                    },
                    required: ['mistake_type', 'original_text', 'corrected_text', 'explanation']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'mark_round_complete',
                description: 'Marca la ronda actual como completada y avanza al alumno a la siguiente dificultad. Usar solo cuando el alumno demostró manejar los objetivos de la ronda actual.',
                parameters: { type: 'object', properties: {} }
            }
        }
    ];
}

/**
 * @param {object} context
 * @param {string} context.tenantId
 * @param {string} context.studentRef
 * @param {string} context.trackOrLanguage -- el `track` real de la sesión
 */
async function getCurrentRound(context) {
    const { tenantId, studentRef, trackOrLanguage } = context;
    const db = getTenantDb(tenantId);

    const { data: progress } = await db
        .from('engine_progress')
        .select('current_item_id, level_reached, completed_item_ids')
        .eq('product', 'coach')
        .eq('student_ref', studentRef)
        .eq('track_or_language', trackOrLanguage)
        .maybeSingle();

    let round = null;
    if (progress?.current_item_id) {
        const { data } = await db.from('interview_rounds').select('*').eq('id', progress.current_item_id).maybeSingle();
        round = data;
    }

    if (!round) {
        const { data } = await db.from('interview_rounds').select('*').eq('track', trackOrLanguage).order('order_index', { ascending: true }).limit(1).maybeSingle();
        round = data;
    }

    if (!round) {
        return { error: 'no_rounds_found', message: `No hay rondas de entrevista cargadas para el track ${trackOrLanguage} todavía.` };
    }

    return {
        round_id: round.id,
        difficulty_tier: round.difficulty_tier,
        title: round.title,
        objectives: round.objectives,
        interviewer_prompt_fragment: round.interviewer_prompt_fragment,
        completed_round_ids: progress?.completed_item_ids || []
    };
}

async function executeEngineCoachTool(toolName, args, context) {
    const { tenantId, studentRef, trackOrLanguage } = context;
    const db = getTenantDb(tenantId);

    switch (toolName) {
        case 'report_mistake': {
            const current = await getCurrentRound(context);
            if (current.error) return current;
            const { mistake_type, original_text, corrected_text, explanation } = args;
            const { error } = await db.from('engine_mistakes').insert({
                product: 'coach', student_ref: studentRef, item_id: current.round_id,
                mistake_type, original_text, corrected_text, explanation
            });
            if (error) return { recorded: false, error: error.message };
            return { recorded: true, round_id: current.round_id, mistake_type, original_text, corrected_text, explanation };
        }

        case 'mark_round_complete': {
            const current = await getCurrentRound(context);
            if (current.error) return current;
            const roundId = current.round_id;

            const { data: currentRound } = await db.from('interview_rounds').select('*').eq('id', roundId).maybeSingle();
            if (!currentRound) return { advanced: false, error: 'round_not_found' };

            const { data: nextRound } = await db
                .from('interview_rounds')
                .select('*')
                .eq('track', currentRound.track)
                .gt('order_index', currentRound.order_index)
                .order('order_index', { ascending: true })
                .limit(1)
                .maybeSingle();

            const completedIds = Array.from(new Set([...(current.completed_round_ids || []), roundId]));

            await db.from('engine_progress').upsert({
                product: 'coach',
                student_ref: studentRef,
                track_or_language: trackOrLanguage,
                current_item_id: nextRound ? nextRound.id : roundId,
                completed_item_ids: completedIds,
                level_reached: nextRound ? nextRound.difficulty_tier : currentRound.difficulty_tier,
                updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,product,student_ref,track_or_language' });

            return nextRound
                ? { advanced: true, next_round_id: nextRound.id, next_round_title: nextRound.title, next_difficulty_tier: nextRound.difficulty_tier }
                : { advanced: false, message: 'Esta era la última ronda disponible para este track -- no hay una siguiente cargada.' };
        }

        default:
            return { error: `tool desconocida: ${toolName}` };
    }
}

module.exports = { getEngineCoachToolDefinitions, executeEngineCoachTool, getCurrentRound };

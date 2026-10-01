/**
 * server/services/interviewCoachTools.js
 *
 * Herramientas reales (OpenAI function calling) para el tenant "coach de
 * entrevistas laborales" -- clon deliberado de tutorTools.js, mismo
 * patrón que bookingTools.js/quoteTools.js: el modelo nunca decide/inventa
 * el avance de ronda ni describe un error solo en el texto del chat, todo
 * pasa por una tool que escribe un valor estructurado real en la base.
 *
 * Reusa getTenantDb() -- fuerza tenant_id en TODAS las queries
 * automáticamente, mismo mecanismo que el resto del proyecto.
 */

const { getTenantDb } = require('../utils/tenantHelper');

function getInterviewToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'get_current_round',
                description: 'Devuelve la ronda de entrevista REAL en la que está el alumno ahora mismo (nunca una futura). Usar al empezar la conversación o si no estás seguro de qué ronda corresponde.',
                parameters: {
                    type: 'object',
                    properties: {
                        student_id: { type: 'string' },
                        track: { type: 'string', description: "Rubro/puesto de la práctica, ej. 'general', 'ventas', 'tech'" }
                    },
                    required: ['student_id', 'track']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'report_mistake',
                description: 'Registra un error REAL de la respuesta del alumno (contenido débil, estructura confusa, comunicación poco clara) -- SIEMPRE que corrijas algo, usá esta tool en vez de (o además de) explicarlo solo en el texto.',
                parameters: {
                    type: 'object',
                    properties: {
                        student_id: { type: 'string' },
                        round_id: { type: 'string' },
                        mistake_type: { type: 'string', enum: ['content', 'structure', 'communication', 'other'] },
                        original_text: { type: 'string', description: 'Lo que respondió el alumno, tal cual' },
                        corrected_text: { type: 'string', description: 'Una versión mejorada de esa respuesta' },
                        explanation: { type: 'string', description: 'Por qué la respuesta original era débil, en 1-2 frases simples' }
                    },
                    required: ['student_id', 'round_id', 'mistake_type', 'original_text', 'corrected_text', 'explanation']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'mark_round_complete',
                description: 'Marca la ronda actual como completada y avanza al alumno a la siguiente dificultad. Usar solo cuando el alumno demostró manejar los objetivos de la ronda actual -- nunca avanzar por decisión propia del modelo sin este chequeo real.',
                parameters: {
                    type: 'object',
                    properties: {
                        student_id: { type: 'string' },
                        round_id: { type: 'string', description: 'La ronda que se está completando (la actual, no la próxima)' }
                    },
                    required: ['student_id', 'round_id']
                }
            }
        }
    ];
}

async function executeInterviewTool(toolName, args, context) {
    const { tenantId } = context;
    const db = getTenantDb(tenantId);

    switch (toolName) {
        case 'get_current_round': {
            const { student_id, track } = args;
            const { data: progress } = await db
                .from('interview_progress')
                .select('current_round_id, difficulty_tier_reached, completed_round_ids')
                .eq('student_id', student_id)
                .eq('track', track)
                .maybeSingle();

            let round = null;
            if (progress?.current_round_id) {
                const { data } = await db.from('interview_rounds').select('*').eq('id', progress.current_round_id).maybeSingle();
                round = data;
            }

            if (!round) {
                // Sin progreso todavía -- primera ronda real del track (order_index más bajo).
                const { data } = await db.from('interview_rounds').select('*').eq('track', track).order('order_index', { ascending: true }).limit(1).maybeSingle();
                round = data;
            }

            if (!round) {
                return { error: 'no_rounds_found', message: `No hay rondas de entrevista cargadas para el track ${track} todavía.` };
            }

            return {
                round_id: round.id,
                difficulty_tier: round.difficulty_tier,
                title: round.title,
                objectives: round.objectives,
                interviewer_prompt_fragment: round.interviewer_prompt_fragment,
                completed_round_ids: progress?.completed_round_ids || []
            };
        }

        case 'report_mistake': {
            const { student_id, round_id, mistake_type, original_text, corrected_text, explanation } = args;
            const { error } = await db.from('interview_mistakes').insert({
                student_id, round_id, mistake_type, original_text, corrected_text, explanation
            });
            if (error) return { recorded: false, error: error.message };
            return { recorded: true };
        }

        case 'mark_round_complete': {
            const { student_id, round_id } = args;
            const { data: currentRound } = await db.from('interview_rounds').select('*').eq('id', round_id).maybeSingle();
            if (!currentRound) return { advanced: false, error: 'round_not_found' };

            const { data: nextRound } = await db
                .from('interview_rounds')
                .select('*')
                .eq('track', currentRound.track)
                .gt('order_index', currentRound.order_index)
                .order('order_index', { ascending: true })
                .limit(1)
                .maybeSingle();

            const { data: existing } = await db
                .from('interview_progress')
                .select('completed_round_ids')
                .eq('student_id', student_id)
                .eq('track', currentRound.track)
                .maybeSingle();

            const completedIds = Array.from(new Set([...(existing?.completed_round_ids || []), round_id]));

            await db.from('interview_progress').upsert({
                student_id,
                track: currentRound.track,
                current_round_id: nextRound ? nextRound.id : round_id,
                completed_round_ids: completedIds,
                difficulty_tier_reached: nextRound ? nextRound.difficulty_tier : currentRound.difficulty_tier,
                updated_at: new Date().toISOString()
            }, { onConflict: 'student_id,tenant_id,track' });

            return nextRound
                ? { advanced: true, next_round_id: nextRound.id, next_round_title: nextRound.title, next_difficulty_tier: nextRound.difficulty_tier }
                : { advanced: false, message: 'Esta era la última ronda disponible para este track -- no hay una siguiente cargada.' };
        }

        default:
            return { error: `tool desconocida: ${toolName}` };
    }
}

module.exports = { getInterviewToolDefinitions, executeInterviewTool };

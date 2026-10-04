/**
 * server/routes/engineApi.js
 *
 * API motor para Puentes Globales (ver plan en elegant-pondering-babbage.md
 * y el informe de diseño entregado -- "Etapa 1": esquema SQL + auth por
 * API key + coach con 1 track + /sessions, /turns, /end + store:false.
 * Sin /catalog, sin /usage, sin tutor todavía.
 *
 * Server-to-server puro -- nunca lo llama un navegador, por eso no hay
 * CORS/JWT/OTP acá, solo authenticateEngineApiKey (ver
 * middleware/engineApiKeyAuth.js). student_ref es un seudónimo opaco
 * que manda el caller -- nunca se acepta/almacena PII real.
 */
const express = require('express');
const router = express.Router();
const { getTenantDb } = require('../utils/tenantHelper');
const { supabaseAdmin, supabase } = require('../services/supabaseClient');
const { authenticateEngineApiKey, engineRateLimiter } = require('../middleware/engineApiKeyAuth');
const { runEngineCoachLoop } = require('../services/engineCoachAgentService');
const { getCurrentRound } = require('../services/engineCoachTools');
const { generateCoachFinalEvaluation } = require('../services/engineSummaryService');

router.use(authenticateEngineApiKey, engineRateLimiter);

const SESSION_TTL_HOURS = 24;
const MAX_TEXT_LENGTH = 2000;
const MAX_HISTORY_TURNS = 20;

// Clon deliberado de BASE_COACH_PERSONA (interviewCoachChat.js) -- la API
// motor nunca toca ese archivo (producto web del tutor/coach), mismo
// criterio ya aplicado 4 veces en este proyecto a "cada feature su
// propio armazón" en vez de una abstracción compartida prematura.
const BASE_COACH_PERSONA = `Sos un coach de entrevistas laborales que hace de entrevistador y da feedback real. Tu objetivo es que el alumno practique responder preguntas de entrevista reales, dentro del tema de la ronda actual, y que mejore de a poco hasta manejar entrevistas difíciles con confianza.

REGLAS FIJAS:
- Actuá como un entrevistador real -- hacé UNA pregunta por turno, esperá la respuesta, y recién ahí das feedback o seguís con la siguiente.
- Cada vez que la respuesta del alumno sea débil (contenido vago, mal estructurada, poco clara), usá la tool report_mistake para registrarlo con una versión mejorada -- nunca lo dejes solo mencionado en el texto libre.
- Cuando el alumno demuestre manejar los objetivos de la ronda actual, usá mark_round_complete para avanzarlo a la siguiente dificultad -- nunca lo anunciés sin haber llamado esa tool primero.
- Mantené el tono profesional pero alentador, como un entrevistador real -- no des una lista larga de consejos genéricos de una.`;

// engine_turns deliberadamente NO tiene columna tenant_id (su aislamiento
// real es vía session_id -> engine_sessions.tenant_id, ya verificado antes
// de tocar esta tabla en cada ruta) -- getTenantDb() le inyectaría
// tenant_id a cada query/insert y rompería contra esa tabla ("Could not
// find the 'tenant_id' column"). Un cliente crudo es correcto acá.
const rawDb = () => supabaseAdmin || supabase;

function isSessionExpired(session) {
    return new Date(session.expires_at).getTime() < Date.now();
}

/**
 * evaluacion_del_turno se deriva GRATIS de los resultados de tool-call ya
 * calculados dentro del mismo loop -- nunca una llamada extra a IA.
 */
function buildTurnEvaluation(toolCalls) {
    const evaluation = {};
    for (const call of toolCalls || []) {
        if (call.name === 'report_mistake' && call.result?.recorded) {
            evaluation.mistake = {
                mistake_type: call.result.mistake_type,
                corrected_text: call.result.corrected_text,
                explanation: call.result.explanation
            };
        }
        if (call.name === 'mark_round_complete') {
            evaluation.round_advanced = !!call.result?.advanced;
            if (call.result?.advanced) {
                evaluation.next_round_title = call.result.next_round_title;
                evaluation.next_difficulty_tier = call.result.next_difficulty_tier;
            }
        }
    }
    return Object.keys(evaluation).length > 0 ? evaluation : null;
}

// POST /sessions -- crea una práctica nueva. Sin llamada a IA (saludo
// templado desde context), store:false real recién empieza a importar
// desde el primer turno real.
router.post('/sessions', async (req, res) => {
    try {
        const tenantId = req.engineTenant.id;
        const { product, student_ref, org_ref, context } = req.body || {};

        if (product !== 'coach') {
            return res.status(400).json({ error: "Etapa 1: solo product='coach' está disponible.", code: 'UNSUPPORTED_PRODUCT' });
        }
        if (!student_ref || typeof student_ref !== 'string' || student_ref.length > 200) {
            return res.status(400).json({ error: 'student_ref requerido (seudónimo, máx 200 caracteres).', code: 'INVALID_STUDENT_REF' });
        }
        const track = context?.track;
        if (!track || typeof track !== 'string') {
            return res.status(400).json({ error: 'context.track requerido.', code: 'INVALID_CONTEXT' });
        }

        const db = getTenantDb(tenantId);
        const { data: hasAnyRound } = await db.from('interview_rounds').select('id').eq('track', track).limit(1).maybeSingle();
        if (!hasAnyRound) {
            return res.status(409).json({ error: `No hay rondas cargadas para el track "${track}" todavía.`, code: 'NO_ROUNDS_FOR_TRACK' });
        }

        const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000).toISOString();
        const { data: session, error } = await db.from('engine_sessions').insert({
            tenant_id: tenantId,
            product: 'coach',
            student_ref,
            org_ref: org_ref || null,
            context: context || {},
            status: 'active',
            expires_at: expiresAt
        }).select('id, created_at, expires_at').single();

        if (error) throw error;

        const role = context?.role || context?.puesto;
        const mensajeInicial = role
            ? `¡Hola! Vamos a practicar una entrevista para el puesto de ${role}. Cuando quieras, empezamos -- contame primero un poco sobre tu experiencia.`
            : '¡Hola! Vamos a practicar una entrevista laboral. Cuando quieras, empezamos -- contame primero un poco sobre tu experiencia.';

        res.status(201).json({
            session_id: session.id,
            mensaje_inicial: mensajeInicial,
            expires_at: session.expires_at
        });
    } catch (err) {
        console.error('[EngineAPI] Error en POST /sessions:', err.message);
        res.status(500).json({ error: 'Error interno.', code: 'INTERNAL_ERROR' });
    }
});

// POST /sessions/:id/turns -- un turno real. Idempotente por
// (session_id, idempotency_key, role) -- un reintento con la misma
// clave nunca vuelve a llamar a la IA.
router.post('/sessions/:id/turns', async (req, res) => {
    try {
        const tenantId = req.engineTenant.id;
        const sessionId = req.params.id;
        const { idempotency_key, text } = req.body || {};

        if (!idempotency_key || typeof idempotency_key !== 'string') {
            return res.status(400).json({ error: 'idempotency_key requerido.', code: 'INVALID_IDEMPOTENCY_KEY' });
        }
        if (!text || typeof text !== 'string' || !text.trim()) {
            return res.status(400).json({ error: 'text requerido.', code: 'INVALID_TEXT' });
        }
        if (text.length > MAX_TEXT_LENGTH) {
            return res.status(400).json({ error: `text supera el máximo de ${MAX_TEXT_LENGTH} caracteres.`, code: 'TEXT_TOO_LONG' });
        }

        const db = getTenantDb(tenantId);
        const { data: session, error: sessionErr } = await db.from('engine_sessions').select('*').eq('id', sessionId).maybeSingle();
        if (sessionErr) throw sessionErr;
        if (!session) return res.status(404).json({ error: 'Sesión no encontrada.', code: 'SESSION_NOT_FOUND' });
        if (session.status === 'ended') {
            return res.status(410).json({ error: 'Esta sesión ya terminó.', code: 'SESSION_ENDED' });
        }
        if (isSessionExpired(session)) {
            await db.from('engine_sessions').update({ status: 'ended', ended_at: new Date().toISOString() }).eq('id', sessionId);
            return res.status(410).json({ error: 'Esta sesión expiró.', code: 'SESSION_EXPIRED' });
        }

        // Idempotencia real: si esta clave ya se procesó, devolvemos lo
        // que ya se calculó en vez de llamar a la IA de nuevo.
        const { data: existingAssistantTurn } = await rawDb()
            .from('engine_turns')
            .select('content, evaluation')
            .eq('session_id', sessionId)
            .eq('idempotency_key', idempotency_key)
            .eq('role', 'assistant')
            .maybeSingle();

        if (existingAssistantTurn) {
            return res.json({
                reply: existingAssistantTurn.content,
                evaluacion_del_turno: existingAssistantTurn.evaluation || null,
                idempotent_replay: true
            });
        }

        const track = session.context?.track;
        const round = await getCurrentRound({ tenantId, studentRef: session.student_ref, trackOrLanguage: track });
        if (round.error) {
            return res.status(409).json({ error: round.message || 'No hay rondas cargadas.', code: 'NO_ROUNDS_FOR_TRACK' });
        }

        const { data: pastTurns } = await rawDb()
            .from('engine_turns')
            .select('role, content, created_at')
            .eq('session_id', sessionId)
            .order('created_at', { ascending: true })
            .limit(MAX_HISTORY_TURNS);
        const history = (pastTurns || []).map(t => ({ role: t.role, content: t.content }));

        const systemPrompt = `${BASE_COACH_PERSONA}\n\nTRACK: ${track}\nDIFICULTAD ACTUAL: ${round.difficulty_tier}\nRONDA ACTUAL: ${round.title}\nOBJETIVOS DE ESTA RONDA: ${round.objectives || 'sin objetivos específicos cargados'}\n\nCONTENIDO DE LA RONDA:\n${round.interviewer_prompt_fragment}`;

        const trimmedText = text.trim();

        const { error: userInsertErr } = await rawDb().from('engine_turns').insert({
            session_id: sessionId, idempotency_key, role: 'user', content: trimmedText
        });
        if (userInsertErr && userInsertErr.code !== '23505') throw userInsertErr; // 23505 = ya existía (reintento concurrente), seguimos igual

        const result = await runEngineCoachLoop({
            systemPrompt, history, userMsg: trimmedText,
            tenantId, studentRef: session.student_ref, trackOrLanguage: track
        });
        const reply = result.text || 'Disculpá, no pude procesar eso. ¿Podés repetirlo?';
        const evaluacionDelTurno = buildTurnEvaluation(result.toolCalls);

        await rawDb().from('engine_turns').insert({
            session_id: sessionId, idempotency_key, role: 'assistant',
            content: reply, evaluation: evaluacionDelTurno
        });

        await db.from('engine_sessions').update({ last_activity_at: new Date().toISOString() }).eq('id', sessionId);

        res.json({ reply, evaluacion_del_turno: evaluacionDelTurno, idempotent_replay: false });
    } catch (err) {
        console.error('[EngineAPI] Error en POST /sessions/:id/turns:', err.message);
        res.status(500).json({ error: 'Error interno.', code: 'INTERNAL_ERROR' });
    }
});

// POST /sessions/:id/end -- cierra la sesión. UNA llamada extra a IA
// (la rúbrica final), modelada en conversationAnalysisService.js.
router.post('/sessions/:id/end', async (req, res) => {
    try {
        const tenantId = req.engineTenant.id;
        const sessionId = req.params.id;

        const db = getTenantDb(tenantId);
        const { data: session, error: sessionErr } = await db.from('engine_sessions').select('*').eq('id', sessionId).maybeSingle();
        if (sessionErr) throw sessionErr;
        if (!session) return res.status(404).json({ error: 'Sesión no encontrada.', code: 'SESSION_NOT_FOUND' });

        if (session.status === 'ended') {
            return res.json({ session_id: sessionId, status: 'ended', final_evaluation: session.final_evaluation || null, already_ended: true });
        }

        const { data: turns } = await rawDb()
            .from('engine_turns')
            .select('role, content, created_at')
            .eq('session_id', sessionId)
            .order('created_at', { ascending: true });

        const finalEvaluation = await generateCoachFinalEvaluation({
            tenantId, instanceId: session.id,
            turns: (turns || []).map(t => ({ role: t.role, content: t.content }))
        });

        const { data: updated, error: updateErr } = await db.from('engine_sessions').update({
            status: 'ended',
            ended_at: new Date().toISOString(),
            final_evaluation: finalEvaluation
        }).eq('id', sessionId).select('id, status, final_evaluation').single();
        if (updateErr) throw updateErr;

        res.json({ session_id: updated.id, status: updated.status, final_evaluation: updated.final_evaluation, already_ended: false });
    } catch (err) {
        console.error('[EngineAPI] Error en POST /sessions/:id/end:', err.message);
        res.status(500).json({ error: 'Error interno.', code: 'INTERNAL_ERROR' });
    }
});

module.exports = router;
// Expuesto solo para tests unitarios de la lógica pura (mismo patrón ya
// usado en whatsappSaas.js con __intentUtils) -- no es parte del contrato
// público del router.
module.exports.__testables = { buildTurnEvaluation, isSessionExpired };

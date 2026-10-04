/**
 * server/routes/engineApi.js
 *
 * API motor para Puentes Globales (ver plan en elegant-pondering-babbage.md
 * y el informe de diseño entregado). "Etapa 1" (coach con 1 track,
 * /sessions+/turns+/end) ya cerrada y verificada contra producción real.
 * "Etapa 2" (este cambio): se suma el producto `tutor` a los mismos 3
 * endpoints + GET /catalog para que el caller sepa qué tracks/idiomas
 * están cargados antes de abrir una sesión. Sin /usage todavía
 * (Etapa 3).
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
const { runEngineTutorLoop } = require('../services/engineTutorAgentService');
const { getCurrentLesson } = require('../services/engineTutorTools');
const { generateCoachFinalEvaluation, generateTutorFinalEvaluation } = require('../services/engineSummaryService');
const { getTenantUsageByOrgRef } = require('../services/aiCostTracker');

router.use(authenticateEngineApiKey, engineRateLimiter);

const SESSION_TTL_HOURS = 24;
const MAX_TEXT_LENGTH = 2000;
const MAX_HISTORY_TURNS = 20;
const SUPPORTED_PRODUCTS = ['coach', 'tutor'];

// Clones deliberados de BASE_COACH_PERSONA/BASE_TUTOR_PERSONA
// (interviewCoachChat.js/studentChat.js) -- la API motor nunca toca esos
// archivos (producto web del tutor/coach), mismo criterio ya aplicado
// varias veces en este proyecto a "cada feature su propio armazón" en
// vez de una abstracción compartida prematura.
const BASE_COACH_PERSONA = `Sos un coach de entrevistas laborales que hace de entrevistador y da feedback real. Tu objetivo es que el alumno practique responder preguntas de entrevista reales, dentro del tema de la ronda actual, y que mejore de a poco hasta manejar entrevistas difíciles con confianza.

REGLAS FIJAS:
- Actuá como un entrevistador real -- hacé UNA pregunta por turno, esperá la respuesta, y recién ahí das feedback o seguís con la siguiente.
- Cada vez que la respuesta del alumno sea débil (contenido vago, mal estructurada, poco clara), usá la tool report_mistake para registrarlo con una versión mejorada -- nunca lo dejes solo mencionado en el texto libre.
- Cuando el alumno demuestre manejar los objetivos de la ronda actual, usá mark_round_complete para avanzarlo a la siguiente dificultad -- nunca lo anunciés sin haber llamado esa tool primero.
- Mantené el tono profesional pero alentador, como un entrevistador real -- no des una lista larga de consejos genéricos de una.`;

const BASE_TUTOR_PERSONA = `Sos un tutor de idiomas paciente y motivador. Tu objetivo es que el alumno practique conversación real en el idioma que está aprendiendo, dentro del tema de la lección actual, y que avance de a poco hasta dominarla.

REGLAS FIJAS:
- Cada vez que el alumno cometa un error real (gramática, vocabulario, u otro), usá la tool report_mistake para registrarlo -- nunca lo dejes solo mencionado en el texto libre.
- Cuando el alumno demuestre manejar los objetivos de la lección actual, usá mark_lesson_complete para avanzarlo -- nunca lo anunciés sin haber llamado esa tool primero.
- Mantené las respuestas breves y conversacionales, como una clase real -- no des una lista larga de reglas gramaticales de una.`;

// engine_turns deliberadamente NO tiene columna tenant_id (su aislamiento
// real es vía session_id -> engine_sessions.tenant_id, ya verificado antes
// de tocar esta tabla en cada ruta) -- getTenantDb() le inyectaría
// tenant_id a cada query/insert y rompería contra esa tabla ("Could not
// find the 'tenant_id' column"). Un cliente crudo es correcto acá.
const rawDb = () => supabaseAdmin || supabase;

// Config por producto -- centraliza las 6 diferencias reales entre coach y
// tutor (nombre del campo de contexto, tabla/columna de catálogo, tool
// loop, persona, mensaje de error de "sin contenido"). El resto de la
// lógica de las 3 rutas es idéntica para los 2 productos.
const PRODUCT_CONFIG = {
    coach: {
        contextField: 'track',
        catalogTable: 'interview_rounds',
        catalogColumn: 'track',
        catalogLabel: 'rondas',
        persona: BASE_COACH_PERSONA,
        getCurrentItem: getCurrentRound,
        runLoop: runEngineCoachLoop,
        generateFinalEvaluation: generateCoachFinalEvaluation,
        buildSystemPrompt: (persona, trackOrLanguage, item) =>
            `${persona}\n\nTRACK: ${trackOrLanguage}\nDIFICULTAD ACTUAL: ${item.difficulty_tier}\nRONDA ACTUAL: ${item.title}\nOBJETIVOS DE ESTA RONDA: ${item.objectives || 'sin objetivos específicos cargados'}\n\nCONTENIDO DE LA RONDA:\n${item.interviewer_prompt_fragment}`
    },
    tutor: {
        contextField: 'language',
        catalogTable: 'lessons',
        catalogColumn: 'language',
        catalogLabel: 'lecciones',
        persona: BASE_TUTOR_PERSONA,
        getCurrentItem: getCurrentLesson,
        runLoop: runEngineTutorLoop,
        generateFinalEvaluation: generateTutorFinalEvaluation,
        buildSystemPrompt: (persona, trackOrLanguage, item) =>
            `${persona}\n\nIDIOMA: ${trackOrLanguage}\nNIVEL ACTUAL: ${item.cefr_level}\nLECCIÓN ACTUAL: ${item.title}\nOBJETIVOS DE ESTA LECCIÓN: ${item.objectives || 'sin objetivos específicos cargados'}\n\nCONTENIDO DE LA LECCIÓN:\n${item.teaching_prompt_fragment}`
    }
};

function isSessionExpired(session) {
    return new Date(session.expires_at).getTime() < Date.now();
}

/**
 * evaluacion_del_turno se deriva GRATIS de los resultados de tool-call ya
 * calculados dentro del mismo loop -- nunca una llamada extra a IA.
 * Nombres de campo product-agnósticos (advanced/next_item_title/
 * next_level) -- mark_round_complete (coach) y mark_lesson_complete
 * (tutor) se normalizan a la misma forma de salida.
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
        if (call.name === 'mark_round_complete' || call.name === 'mark_lesson_complete') {
            evaluation.advanced = !!call.result?.advanced;
            if (call.result?.advanced) {
                evaluation.next_item_title = call.result.next_round_title || call.result.next_lesson_title;
                evaluation.next_level = call.result.next_difficulty_tier || call.result.next_cefr_level;
            }
        }
    }
    return Object.keys(evaluation).length > 0 ? evaluation : null;
}

// GET /catalog -- qué tracks (coach) / idiomas (tutor) tiene cargados este
// tenant, para que el caller sepa qué puede abrir en POST /sessions antes
// de intentarlo. Agregación hecha en JS (catálogos chicos en esta etapa,
// no justifica una RPC de SQL todavía).
router.get('/catalog', async (req, res) => {
    try {
        const tenantId = req.engineTenant.id;
        const db = getTenantDb(tenantId);

        const { data: rounds } = await db.from('interview_rounds').select('track, difficulty_tier');
        const { data: lessons } = await db.from('lessons').select('language, cefr_level');

        const coachByTrack = {};
        for (const r of rounds || []) {
            if (!coachByTrack[r.track]) coachByTrack[r.track] = { track: r.track, rounds: 0, difficulty_tiers: new Set() };
            coachByTrack[r.track].rounds += 1;
            if (r.difficulty_tier) coachByTrack[r.track].difficulty_tiers.add(r.difficulty_tier);
        }

        const tutorByLanguage = {};
        for (const l of lessons || []) {
            if (!tutorByLanguage[l.language]) tutorByLanguage[l.language] = { language: l.language, lessons: 0, cefr_levels: new Set() };
            tutorByLanguage[l.language].lessons += 1;
            if (l.cefr_level) tutorByLanguage[l.language].cefr_levels.add(l.cefr_level);
        }

        res.json({
            coach: Object.values(coachByTrack).map(c => ({ ...c, difficulty_tiers: Array.from(c.difficulty_tiers) })),
            tutor: Object.values(tutorByLanguage).map(t => ({ ...t, cefr_levels: Array.from(t.cefr_levels) }))
        });
    } catch (err) {
        console.error('[EngineAPI] Error en GET /catalog:', err.message);
        res.status(500).json({ error: 'Error interno.', code: 'INTERNAL_ERROR' });
    }
});

// GET /usage -- gasto real agregado del tenant, por org_ref de marca
// blanca. ?from=ISO&to=ISO (default: últimos 30 días), ?org_ref=X opcional
// para ver una sola organización. Nunca expone datos de otro tenant --
// aislamiento real vía req.engineTenant.id, nunca un parámetro del caller.
router.get('/usage', async (req, res) => {
    try {
        const tenantId = req.engineTenant.id;
        const { from, to, org_ref } = req.query;

        let since, until;
        if (from) {
            since = new Date(from);
            if (isNaN(since.getTime())) return res.status(400).json({ error: "from inválido (usar formato ISO, ej. '2026-10-01').", code: 'INVALID_DATE_RANGE' });
        }
        if (to) {
            until = new Date(to);
            if (isNaN(until.getTime())) return res.status(400).json({ error: "to inválido (usar formato ISO, ej. '2026-10-31').", code: 'INVALID_DATE_RANGE' });
        }
        if (since && until && since.getTime() > until.getTime()) {
            return res.status(400).json({ error: 'from no puede ser posterior a to.', code: 'INVALID_DATE_RANGE' });
        }

        const usage = await getTenantUsageByOrgRef(tenantId, { since, until, orgRef: org_ref || undefined });
        res.json(usage);
    } catch (err) {
        console.error('[EngineAPI] Error en GET /usage:', err.message);
        res.status(500).json({ error: 'Error interno.', code: 'INTERNAL_ERROR' });
    }
});

// POST /sessions -- crea una práctica nueva. Sin llamada a IA (saludo
// templado desde context), store:false real recién empieza a importar
// desde el primer turno real.
router.post('/sessions', async (req, res) => {
    try {
        const tenantId = req.engineTenant.id;
        const { product, student_ref, org_ref, context } = req.body || {};

        if (!SUPPORTED_PRODUCTS.includes(product)) {
            return res.status(400).json({ error: `product debe ser uno de: ${SUPPORTED_PRODUCTS.join(', ')}.`, code: 'UNSUPPORTED_PRODUCT' });
        }
        if (!student_ref || typeof student_ref !== 'string' || student_ref.length > 200) {
            return res.status(400).json({ error: 'student_ref requerido (seudónimo, máx 200 caracteres).', code: 'INVALID_STUDENT_REF' });
        }

        const config = PRODUCT_CONFIG[product];
        const trackOrLanguage = context?.[config.contextField];
        if (!trackOrLanguage || typeof trackOrLanguage !== 'string') {
            return res.status(400).json({ error: `context.${config.contextField} requerido.`, code: 'INVALID_CONTEXT' });
        }

        const db = getTenantDb(tenantId);
        const { data: hasAnyItem } = await db.from(config.catalogTable).select('id').eq(config.catalogColumn, trackOrLanguage).limit(1).maybeSingle();
        if (!hasAnyItem) {
            return res.status(409).json({ error: `No hay ${config.catalogLabel} cargadas para ${config.contextField}="${trackOrLanguage}" todavía.`, code: 'NO_CONTENT_FOR_CONTEXT' });
        }

        const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000).toISOString();
        const { data: session, error } = await db.from('engine_sessions').insert({
            tenant_id: tenantId,
            product,
            student_ref,
            org_ref: org_ref || null,
            context: context || {},
            status: 'active',
            expires_at: expiresAt
        }).select('id, created_at, expires_at').single();

        if (error) throw error;

        let mensajeInicial;
        if (product === 'coach') {
            const role = context?.role || context?.puesto;
            mensajeInicial = role
                ? `¡Hola! Vamos a practicar una entrevista para el puesto de ${role}. Cuando quieras, empezamos -- contame primero un poco sobre tu experiencia.`
                : '¡Hola! Vamos a practicar una entrevista laboral. Cuando quieras, empezamos -- contame primero un poco sobre tu experiencia.';
        } else {
            mensajeInicial = '¡Hola! Vamos a practicar conversación. Cuando quieras, empezamos -- contame algo de vos para arrancar.';
        }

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

        const config = PRODUCT_CONFIG[session.product];
        const trackOrLanguage = session.context?.[config.contextField];
        const currentItem = await config.getCurrentItem({ tenantId, studentRef: session.student_ref, trackOrLanguage });
        if (currentItem.error) {
            return res.status(409).json({ error: currentItem.message || `No hay ${config.catalogLabel} cargadas.`, code: 'NO_CONTENT_FOR_CONTEXT' });
        }

        const { data: pastTurns } = await rawDb()
            .from('engine_turns')
            .select('role, content, created_at')
            .eq('session_id', sessionId)
            .order('created_at', { ascending: true })
            .limit(MAX_HISTORY_TURNS);
        const history = (pastTurns || []).map(t => ({ role: t.role, content: t.content }));

        const systemPrompt = config.buildSystemPrompt(config.persona, trackOrLanguage, currentItem);

        const trimmedText = text.trim();

        const { error: userInsertErr } = await rawDb().from('engine_turns').insert({
            session_id: sessionId, idempotency_key, role: 'user', content: trimmedText
        });
        if (userInsertErr && userInsertErr.code !== '23505') throw userInsertErr; // 23505 = ya existía (reintento concurrente), seguimos igual

        const result = await config.runLoop({
            systemPrompt, history, userMsg: trimmedText,
            tenantId, studentRef: session.student_ref, trackOrLanguage,
            sessionId: session.id, orgRef: session.org_ref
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
// (la rúbrica final, distinta por producto), modelada en
// conversationAnalysisService.js.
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

        const config = PRODUCT_CONFIG[session.product];
        const finalEvaluation = await config.generateFinalEvaluation({
            tenantId, instanceId: session.id, orgRef: session.org_ref,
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

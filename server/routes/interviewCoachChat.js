/**
 * server/routes/interviewCoachChat.js
 *
 * Controlador del chat del coach de entrevistas -- clon de
 * studentChat.js, mismo rol que messageRouter.js cumple hoy para
 * WhatsApp: persiste los turnos reales y vuelve a llamar al loop de IA
 * (interviewCoachAgentService.js) por cada mensaje nuevo. Todas las
 * rutas van detrás de authenticateStudent (mismo middleware que el
 * tutor -- el JWT de alumno no distingue producto, solo tenant+student).
 */
const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { authenticateStudent } = require('../middleware/studentAuth');
const { getTenantDb } = require('../utils/tenantHelper');
const { executeInterviewTool } = require('../services/interviewCoachTools');
const { runInterviewAgentLoop } = require('../services/interviewCoachAgentService');
const { hasAddonForTenant } = require('../services/addonAccess');

async function requireInterviewCoachAddon(req, res, next) {
    if (!(await hasAddonForTenant(req.student.tenantId, 'interview_coach_purchased'))) {
        return res.status(403).json({ error: 'El Coach de Entrevistas IA no está activado para este negocio todavía.', code: 'ADDON_NOT_PURCHASED' });
    }
    next();
}

const MAX_TEXT_LENGTH = 2000;
const MAX_HISTORY_LENGTH = 20;

const chatLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    message: { error: 'Demasiados mensajes, esperá un momento.' },
    standardHeaders: true,
    legacyHeaders: false
});

const BASE_COACH_PERSONA = `Sos un coach de entrevistas laborales que hace de entrevistador y da feedback real. Tu objetivo es que el alumno practique responder preguntas de entrevista reales, dentro del tema de la ronda actual, y que mejore de a poco hasta manejar entrevistas difíciles con confianza.

REGLAS FIJAS:
- Actuá como un entrevistador real -- hacé UNA pregunta por turno, esperá la respuesta, y recién ahí das feedback o seguís con la siguiente.
- Cada vez que la respuesta del alumno sea débil (contenido vago, mal estructurada, poco clara), usá la tool report_mistake para registrarlo con una versión mejorada -- nunca lo dejes solo mencionado en el texto libre.
- Cuando el alumno demuestre manejar los objetivos de la ronda actual, usá mark_round_complete para avanzarlo a la siguiente dificultad -- nunca lo anunciés sin haber llamado esa tool primero.
- Si no sabés en qué ronda está el alumno, usá get_current_round antes de preguntar nada.
- Mantené el tono profesional pero alentador, como un entrevistador real -- no des una lista larga de consejos genéricos de una.`;

function instanceIdFor(tenantId) {
    return `coach_${tenantId}`;
}

router.post('/message', authenticateStudent, requireInterviewCoachAddon, chatLimiter, async (req, res) => {
    try {
        const { tenantId, studentId } = req.student;
        const { message, track } = req.body || {};
        if (!message || !String(message).trim()) return res.status(400).json({ error: 'message requerido' });
        if (!track) return res.status(400).json({ error: 'track requerido' });
        if (String(message).length > MAX_TEXT_LENGTH) return res.status(400).json({ error: 'Mensaje demasiado largo' });

        const db = getTenantDb(tenantId);
        const instanceId = instanceIdFor(tenantId);

        const { data: pastMessages } = await db
            .from('messages')
            .select('direction, content, created_at')
            .eq('instance_id', instanceId)
            .eq('remote_jid', studentId)
            .order('created_at', { ascending: false })
            .limit(MAX_HISTORY_LENGTH);
        const history = (pastMessages || [])
            .reverse()
            .map(m => ({ role: m.direction === 'OUTBOUND' ? 'assistant' : 'user', content: m.content }));

        const round = await executeInterviewTool('get_current_round', { student_id: studentId, track }, { tenantId });
        if (round.error) return res.status(409).json({ error: round.message || 'No hay rondas de entrevista cargadas todavía.' });

        const systemPrompt = `${BASE_COACH_PERSONA}\n\nRUBRO/TRACK: ${track}\nDIFICULTAD ACTUAL: ${round.difficulty_tier}\nRONDA ACTUAL (ID: ${round.round_id}): ${round.title}\nOBJETIVOS DE ESTA RONDA: ${round.objectives || 'sin objetivos específicos cargados'}\n\nCONTENIDO DE LA RONDA:\n${round.interviewer_prompt_fragment}\n\nCuando llames a report_mistake o mark_round_complete, usá student_id="${studentId}" y round_id="${round.round_id}" exactos.`;

        const trimmedMessage = String(message).trim().slice(0, MAX_TEXT_LENGTH);

        await db.from('messages').insert({
            instance_id: instanceId, remote_jid: studentId,
            direction: 'INBOUND', message_type: 'text', content: trimmedMessage
        });

        const result = await runInterviewAgentLoop({ systemPrompt, history, userMsg: trimmedMessage, tenantId, studentId });
        const reply = result.text || 'Disculpá, no pude procesar eso. ¿Podés repetirlo?';

        await db.from('messages').insert({
            instance_id: instanceId, remote_jid: studentId,
            direction: 'OUTBOUND', message_type: 'text', content: reply
        });

        res.json({ reply, round: { id: round.round_id, title: round.title, difficulty_tier: round.difficulty_tier } });
    } catch (err) {
        console.error('[InterviewCoachChat] Error:', err.message);
        res.status(500).json({ error: 'Hubo un error. Intentá de nuevo.' });
    }
});

router.get('/progress', authenticateStudent, requireInterviewCoachAddon, async (req, res) => {
    try {
        const { tenantId, studentId } = req.student;
        const { track } = req.query;
        if (!track) return res.status(400).json({ error: 'track requerido' });

        const db = getTenantDb(tenantId);

        const { data: progress } = await db
            .from('interview_progress')
            .select('current_round_id, completed_round_ids, difficulty_tier_reached')
            .eq('student_id', studentId)
            .eq('track', track)
            .maybeSingle();

        let currentRound = null;
        if (progress?.current_round_id) {
            const { data } = await db.from('interview_rounds').select('id, title, difficulty_tier, objectives').eq('id', progress.current_round_id).maybeSingle();
            currentRound = data;
        }

        const { data: mistakes } = await db
            .from('interview_mistakes')
            .select('mistake_type, original_text, corrected_text, explanation, created_at')
            .eq('student_id', studentId)
            .order('created_at', { ascending: false })
            .limit(10);

        res.json({
            currentRound,
            completedCount: (progress?.completed_round_ids || []).length,
            difficultyTierReached: progress?.difficulty_tier_reached || null,
            recentMistakes: mistakes || []
        });
    } catch (err) {
        console.error('[InterviewCoachChat] Error en /progress:', err.message);
        res.status(500).json({ error: 'No se pudo cargar el progreso.' });
    }
});

module.exports = router;

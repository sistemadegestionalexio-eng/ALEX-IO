/**
 * server/routes/studentChat.js
 *
 * Controlador del chat del tutor de idiomas -- mismo rol que
 * messageRouter.js cumple hoy para WhatsApp: persiste los turnos reales
 * y vuelve a llamar al loop de IA (tutorAgentService.js) por cada
 * mensaje nuevo. Todas las rutas van detrás de authenticateStudent
 * (JWT de alumno, separado de authenticateTenant).
 */
const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { authenticateStudent } = require('../middleware/studentAuth');
const { getTenantDb } = require('../utils/tenantHelper');
const { executeTutorTool } = require('../services/tutorTools');
const { runTutorAgentLoop } = require('../services/tutorAgentService');
const { hasAddonForTenant } = require('../services/addonAccess');

// "Un conector más" (1 oct 2026) -- mismo gate que studentAuth.js, pero
// acá se re-chequea en cada request (no solo al loguearse): si el
// SuperAdmin lo apaga después de que un alumno ya se logueó, el chat se
// corta en el próximo mensaje, no sigue funcionando con un JWT viejo.
async function requireTutorAddon(req, res, next) {
    if (!(await hasAddonForTenant(req.student.tenantId, 'language_tutor_purchased'))) {
        return res.status(403).json({ error: 'El Tutor de Idiomas IA no está activado para este negocio todavía.', code: 'ADDON_NOT_PURCHASED' });
    }
    next();
}

const MAX_TEXT_LENGTH = 2000;
const MAX_HISTORY_LENGTH = 20;

const chatLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20, // 20 mensajes/min por IP -- alcanza de sobra para una clase real, corta abuso
    message: { error: 'Demasiados mensajes, esperá un momento.' },
    standardHeaders: true,
    legacyHeaders: false
});

const BASE_TUTOR_PERSONA = `Sos un tutor de idiomas paciente y motivador. Tu objetivo es que el alumno practique conversación real en el idioma que está aprendiendo, dentro del tema de la lección actual, y que avance de a poco hasta dominarla.

REGLAS FIJAS:
- Cada vez que el alumno cometa un error real (gramática, vocabulario, u otro), usá la tool report_mistake para registrarlo -- nunca lo dejes solo mencionado en el texto libre.
- Cuando el alumno demuestre manejar los objetivos de la lección actual, usá mark_lesson_complete para avanzarlo -- nunca lo anunciés sin haber llamado esa tool primero.
- Si no sabés en qué lección está el alumno, usá get_current_lesson antes de responder.
- Mantené las respuestas breves y conversacionales, como una clase real -- no des una lista larga de reglas gramaticales de una.`;

function instanceIdFor(tenantId) {
    return `tutor_${tenantId}`;
}

router.post('/message', authenticateStudent, requireTutorAddon, chatLimiter, async (req, res) => {
    try {
        const { tenantId, studentId } = req.student;
        const { message, language } = req.body || {};
        if (!message || !String(message).trim()) return res.status(400).json({ error: 'message requerido' });
        if (!language) return res.status(400).json({ error: 'language requerido' });
        if (String(message).length > MAX_TEXT_LENGTH) return res.status(400).json({ error: 'Mensaje demasiado largo' });

        const db = getTenantDb(tenantId);
        const instanceId = instanceIdFor(tenantId);

        // Historial real de la conversación (mismo esquema `messages` que
        // el resto del proyecto -- remote_jid = studentId acá).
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

        const lesson = await executeTutorTool('get_current_lesson', { student_id: studentId, language }, { tenantId });
        if (lesson.error) return res.status(409).json({ error: lesson.message || 'No hay currícula cargada para este idioma todavía.' });

        const systemPrompt = `${BASE_TUTOR_PERSONA}\n\nIDIOMA: ${language}\nNIVEL ACTUAL: ${lesson.cefr_level}\nLECCIÓN ACTUAL (ID: ${lesson.lesson_id}): ${lesson.title}\nOBJETIVOS DE ESTA LECCIÓN: ${lesson.objectives || 'sin objetivos específicos cargados'}\n\nCONTENIDO DE LA LECCIÓN:\n${lesson.teaching_prompt_fragment}\n\nCuando llames a report_mistake o mark_lesson_complete, usá student_id="${studentId}" y lesson_id="${lesson.lesson_id}" exactos.`;

        const trimmedMessage = String(message).trim().slice(0, MAX_TEXT_LENGTH);

        await db.from('messages').insert({
            instance_id: instanceId, remote_jid: studentId,
            direction: 'INBOUND', message_type: 'text', content: trimmedMessage
        });

        const result = await runTutorAgentLoop({ systemPrompt, history, userMsg: trimmedMessage, tenantId, studentId });
        const reply = result.text || 'Disculpá, no pude procesar eso. ¿Podés repetirlo?';

        await db.from('messages').insert({
            instance_id: instanceId, remote_jid: studentId,
            direction: 'OUTBOUND', message_type: 'text', content: reply
        });

        res.json({ reply, lesson: { id: lesson.lesson_id, title: lesson.title, cefr_level: lesson.cefr_level } });
    } catch (err) {
        console.error('[StudentChat] Error:', err.message);
        res.status(500).json({ error: 'Hubo un error. Intentá de nuevo.' });
    }
});

router.get('/progress', authenticateStudent, requireTutorAddon, async (req, res) => {
    try {
        const { tenantId, studentId } = req.student;
        const { language } = req.query;
        if (!language) return res.status(400).json({ error: 'language requerido' });

        const db = getTenantDb(tenantId);

        const { data: progress } = await db
            .from('student_progress')
            .select('current_lesson_id, completed_lesson_ids, cefr_level_reached')
            .eq('student_id', studentId)
            .eq('language', language)
            .maybeSingle();

        let currentLesson = null;
        if (progress?.current_lesson_id) {
            const { data } = await db.from('lessons').select('id, title, cefr_level, objectives').eq('id', progress.current_lesson_id).maybeSingle();
            currentLesson = data;
        }

        const { data: mistakes } = await db
            .from('student_mistakes')
            .select('mistake_type, original_text, corrected_text, explanation, created_at')
            .eq('student_id', studentId)
            .order('created_at', { ascending: false })
            .limit(10);

        res.json({
            currentLesson,
            completedCount: (progress?.completed_lesson_ids || []).length,
            cefrLevelReached: progress?.cefr_level_reached || null,
            recentMistakes: mistakes || []
        });
    } catch (err) {
        console.error('[StudentChat] Error en /progress:', err.message);
        res.status(500).json({ error: 'No se pudo cargar el progreso.' });
    }
});

module.exports = router;

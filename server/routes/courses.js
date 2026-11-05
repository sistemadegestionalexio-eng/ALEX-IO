/**
 * server/routes/courses.js
 *
 * 5 nov 2026: CRUD mínimo de dashboard para course_enrollees -- antes de
 * esto, la única forma de cargar un alumno era el script de siembra
 * ficticia (scripts/seed_course_enrollees_demo.js). Reusa el motor ya
 * probado de courseReminderService.js (scheduleCourseReminders) para no
 * duplicar la lógica de agendar recordatorios.
 *
 * Usa supabaseAdmin directo (no getTenantDb) -- mismo patrón que ya usa
 * courseReminderService.js para esta tabla, porque
 * 77_COURSE_EXPIRY_REMINDERS.sql habilita RLS en course_enrollees sin
 * definir políticas para el rol autenticado normal (solo service_role
 * tiene acceso hoy).
 */
const express = require('express');
const router = express.Router();
const { supabaseAdmin, supabase } = require('../services/supabaseClient');
const { authenticateTenant } = require('../middleware/auth');
const { scheduleCourseReminders } = require('../services/courseReminderService');

const db = () => supabaseAdmin || supabase;

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// GET /api/saas/courses/enrollees -- lista de alumnos del tenant, los que vencen antes primero.
router.get('/enrollees', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await db()
            .from('course_enrollees')
            .select('*')
            .eq('tenant_id', req.tenant.id)
            .order('expires_at', { ascending: true });
        if (error) throw error;
        res.json({ enrollees: data || [] });
    } catch (err) {
        console.error('[Courses Route] Error listando alumnos:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al obtener los alumnos') });
    }
});

// POST /api/saas/courses/enrollees -- alta de alumno + agenda sus recordatorios reales.
router.post('/enrollees', authenticateTenant, async (req, res) => {
    try {
        const { name, phone, email, course_name, expires_at, instance_id } = req.body;
        if (!name || !phone || !course_name || !expires_at) {
            return res.status(400).json({ error: 'name, phone, course_name y expires_at son requeridos' });
        }

        const { data, error } = await db()
            .from('course_enrollees')
            .insert({
                tenant_id: req.tenant.id,
                name,
                phone,
                email: email || null,
                course_name,
                expires_at,
                instance_id: instance_id || null
            })
            .select('*')
            .single();

        if (error) throw error;

        await scheduleCourseReminders(req.tenant.id, data.id, data.expires_at);

        res.status(201).json({ success: true, enrollee: data });
    } catch (err) {
        console.error('[Courses Route] Error creando alumno:', err.message);
        res.status(400).json({ error: safeError(err, 'Error al crear el alumno') });
    }
});

// PUT /api/saas/courses/enrollees/:id/deactivate -- da de baja al alumno
// y limpia los recordatorios todavía no enviados (mismo criterio que
// cancelAppointment() en appointmentService.js).
router.put('/enrollees/:id/deactivate', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await db()
            .from('course_enrollees')
            .update({ active: false, updated_at: new Date().toISOString() })
            .eq('id', req.params.id)
            .eq('tenant_id', req.tenant.id)
            .select('id')
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Alumno no encontrado' });

        await db().from('course_enrollee_reminders')
            .delete()
            .eq('enrollee_id', req.params.id)
            .is('sent_at', null);

        res.json({ success: true });
    } catch (err) {
        console.error('[Courses Route] Error desactivando alumno:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al desactivar el alumno') });
    }
});

module.exports = router;

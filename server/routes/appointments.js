const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');
const { getAvailability } = require('../services/availabilityService');
const { createAppointment, rescheduleAppointment } = require('../services/appointmentService');
const { sendRemindersNow, getReminderHealthForTenant } = require('../services/reminderService');

// Middleware to ensure the user is authenticated and part of a tenant
const { authenticateTenant } = require('../middleware/auth');

// 20 agosto 2026 (auditoría STRIDE, Information Disclosure): los catch de
// error 500 de este archivo devolvían err.message crudo -- mismo patrón ya
// corregido en superadmin.js/adminRoutes.js/webchatRoutes.js. El 400 de
// POST / (línea ~54) NO se toca a propósito -- ahí el mensaje es real
// validación de negocio pensada para mostrarse al cliente (ej. "no hay
// turnos disponibles ese día"), no un detalle de implementación.
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// --- ENDPOINTS PARA DASHBOARD (CRUD) ---

// Obtener todas las citas para el dashboard
router.get('/', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('appointments')
            .select('*, services(name), providers(name)')
            .eq('tenant_id', req.tenant.id)
            .order('start_time', { ascending: true });

        if (error) throw error;
        res.json({ appointments: data || [] });
    } catch (err) {
        console.error('[Appointments Route] Error fetching all appointments:', err);
        res.status(500).json({ error: 'Error al obtener la agenda' });
    }
});

// 9 agosto 2026: BookingWidget.jsx (el flujo de auto-reserva de 6 pasos,
// tanto la vista previa dentro del dashboard como -- en teoría -- el
// widget embebible) llama a estas 2 rutas desde siempre, pero nunca
// existieron en este archivo -- confirmado en vivo con un 404 real al
// probar el flujo de punta a punta. `getAvailability()`/`createAppointment()`
// ya existían y ya las usa el agente de IA (bookingTools.js, sección 30
// de CLAUDE.md) -- se reusan acá tal cual, sin reimplementar la lógica.
router.get('/availability', authenticateTenant, async (req, res) => {
    try {
        const { serviceId, providerId, date } = req.query;
        if (!serviceId || !providerId || !date) {
            return res.status(400).json({ error: 'serviceId, providerId y date son requeridos' });
        }
        const slots = await getAvailability(req.tenant.id, serviceId, providerId, new Date(`${date}T00:00:00`));
        res.json({ slots });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// 5 nov 2026 (plan Jarvis, Fase 1): soporta el header estándar
// Idempotency-Key -- un caller externo (Jarvis u otro agente con API
// key de tenant) que reintenta esta misma llamada por timeout recibe
// el turno ya creado en vez de duplicarlo. Ver createAppointment() y
// 78_APPOINTMENT_OVERLAP_CONSTRAINT.sql.
router.post('/', authenticateTenant, async (req, res) => {
    try {
        const idempotencyKey = req.get('Idempotency-Key') || req.body?.idempotency_key || null;
        const appointment = await createAppointment(req.tenant.id, { ...req.body, idempotency_key: idempotencyKey });
        res.json({ success: true, appointment });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// --- SERVICES CRUD ---
router.get('/services', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await supabase.from('services').select('*').eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ services: data || [] });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.post('/services', authenticateTenant, async (req, res) => {
    try {
        // 6 nov 2026: buffer_minutes (limpieza entre turnos) y
        // any_available_provider ("cualquier profesional", gaps #3/#4 del
        // roadmap enterprise de citas) -- default 0/false si el form viejo
        // no los manda, mismo criterio que duration_minutes.
        const { name, duration_minutes, price, color, description, buffer_minutes, any_available_provider } = req.body;
        const { data, error } = await supabase.from('services').insert({
            tenant_id: req.tenant.id, name, duration_minutes, price, color, description,
            buffer_minutes: buffer_minutes || 0,
            any_available_provider: !!any_available_provider
        }).select().single();
        if (error) throw error;
        res.json({ success: true, service: data });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.put('/services/:id', authenticateTenant, async (req, res) => {
    try {
        const { name, duration_minutes, price, color, description, buffer_minutes, any_available_provider } = req.body;
        const { data, error } = await supabase.from('services').update({
            name, duration_minutes, price, color, description,
            buffer_minutes: buffer_minutes || 0,
            any_available_provider: !!any_available_provider,
            updated_at: new Date().toISOString()
        }).eq('id', req.params.id).eq('tenant_id', req.tenant.id).select().single();
        if (error) throw error;
        res.json({ success: true, service: data });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.delete('/services/:id', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('services').delete().eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

// --- PROVIDERS CRUD ---
router.get('/providers', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await supabase.from('providers').select('*').eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ providers: data || [] });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.post('/providers', authenticateTenant, async (req, res) => {
    try {
        // 6 nov 2026: schedule_exceptions (feriados/vacaciones puntuales,
        // gap #3 del roadmap enterprise de citas) -- default [] si el form
        // viejo no lo manda.
        const { name, email, phone, working_hours, schedule_exceptions } = req.body;
        const { data, error } = await supabase.from('providers').insert({
            tenant_id: req.tenant.id, name, email, phone, working_hours,
            schedule_exceptions: Array.isArray(schedule_exceptions) ? schedule_exceptions : []
        }).select().single();
        if (error) throw error;
        res.json({ success: true, provider: data });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.put('/providers/:id', authenticateTenant, async (req, res) => {
    try {
        const { name, email, phone, working_hours, schedule_exceptions } = req.body;
        const { data, error } = await supabase.from('providers').update({
            name, email, phone, working_hours,
            schedule_exceptions: Array.isArray(schedule_exceptions) ? schedule_exceptions : [],
            updated_at: new Date().toISOString()
        }).eq('id', req.params.id).eq('tenant_id', req.tenant.id).select().single();
        if (error) throw error;
        res.json({ success: true, provider: data });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.delete('/providers/:id', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('providers').delete().eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

// --- SETTINGS CRUD ---
// 30 jul 2026: bug real encontrado y corregido de paso -- esta ruta
// apuntaba a `tenant_settings`, una tabla que no existe en ningún lado
// del esquema (confirmado: cero CREATE TABLE en sql/*.sql). La real es
// `business_settings` (13_APPOINTMENT_SCHEDULING.sql, ya usada por
// reminderService.js/getTenantTimezone()). Además el POST desestructuraba
// `req.body.reminders`, pero AppointmentsTab.jsx siempre manda
// `reminder_minutes_before` -- ese campo nunca se guardó. Ambos bugs
// hacían que esta ruta devolviera 500 siempre en el GET (tabla
// inexistente) y guardara timezone/reminders en null en el POST incluso
// si por algún motivo no tiraba error. Se corrige acá porque además hace
// falta esta ruta funcionando para exponer `default_currency` (cotización
// automática, ver quoteTools.js).
router.get('/settings', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await supabase.from('business_settings').select('*').eq('tenant_id', req.tenant.id).maybeSingle();
        if (error) throw error;
        res.json({ settings: data || {} });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

router.post('/settings', authenticateTenant, async (req, res) => {
    try {
        const { timezone, reminder_minutes_before, cancellation_policy, default_currency, avg_deal_value } = req.body;
        const payload = { timezone, reminder_minutes_before, cancellation_policy, default_currency, updated_at: new Date().toISOString() };
        // avg_deal_value alimenta "Valor Estimado" en el CRM Pro Pipeline
        // (ver CrmProTab.jsx) -- solo se toca el campo si vino en el body,
        // para no pisarlo con `undefined` cuando este endpoint se llama
        // desde AppointmentsTab.jsx (que no lo manda).
        if (avg_deal_value !== undefined) payload.avg_deal_value = avg_deal_value === '' ? null : Number(avg_deal_value);

        const { data, error } = await supabase
            .from('business_settings')
            .upsert({ tenant_id: req.tenant.id, ...payload }, { onConflict: 'tenant_id' })
            .select()
            .single();
        if (error) throw error;
        res.json({ success: true, settings: data });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

// --- RECORDATORIOS (25 nov 2026, pedido del dueño) ---
// Mismo botón de demo que courses.js, aplicado a turnos -- sirve para
// cualquier negocio que use agenda (médico, restaurante, etc.), porque
// appointment_reminders no es específico de un rubro.

// GET /api/saas/appointments/reminders/status -- "cuando entra el
// operador a la mañana, mira el estado": cuántos recordatorios están
// vencidos (deberían haber salido y no salieron todavía) o fallidos
// (agotaron los reintentos). Pensado para chequearse al abrir la
// pantalla, no un cron de horario fijo.
router.get('/reminders/status', authenticateTenant, async (req, res) => {
    try {
        const health = await getReminderHealthForTenant(req.tenant.id);
        res.json(health);
    } catch (err) {
        console.error('[Appointments Route] Error consultando estado de recordatorios:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al consultar el estado de los recordatorios') });
    }
});

// POST /api/saas/appointments/reminders/send-now -- manda YA todos los
// recordatorios pendientes del tenant, ignorando scheduled_at.
router.post('/reminders/send-now', authenticateTenant, async (req, res) => {
    try {
        const resultado = await sendRemindersNow(req.tenant.id);
        if (resultado === null) {
            // withLock devuelve null si ya hay un envío en curso para este
            // tenant o si Redis no está disponible en producción
            // (fail-closed, ver utils/redisLock.js).
            return res.status(409).json({ error: 'Ya hay un envío en curso para este tenant (o Redis no está disponible) -- esperá unos segundos y probá de nuevo.' });
        }
        res.json({ success: true, ...resultado });
    } catch (err) {
        console.error('[Appointments Route] Error en envío manual de recordatorios:', err.message);
        res.status(500).json({ error: safeError(err, 'Error al enviar los recordatorios') });
    }
});

// --- APPOINTMENTS PUT ACTIONS ---
router.put('/:id/confirm', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('appointments').update({ status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

// 7 nov 2026 (plan Wolf/Franqui, Fase 1): rescheduleAppointment() ya existía
// como tool interna de la IA (bookingTools.js) desde el 11 sep, pero nunca
// tuvo endpoint REST -- un agente externo con API key de tenant (Wolf) no
// podía reprogramar un turno. Reusa la función real tal cual, misma
// validación de conflicto que ya tiene.
router.put('/:id/reschedule', authenticateTenant, async (req, res) => {
    try {
        const newStartTime = req.body?.new_start_time || req.body?.newStartTime;
        if (!newStartTime) {
            return res.status(400).json({ error: 'new_start_time es requerido (ISO 8601)' });
        }
        const updated = await rescheduleAppointment(req.tenant.id, req.params.id, newStartTime);
        res.json({ success: true, appointment: updated });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.put('/:id/cancel', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('appointments').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: safeError(err) }); }
});

module.exports = router;

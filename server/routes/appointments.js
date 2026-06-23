const express = require('express');
const router = express.Router();
const { getTenantDb } = require('../utils/tenantHelper');
const { getAvailability } = require('../services/availabilityService');
const { createAppointment, confirmAppointment, cancelAppointment } = require('../services/appointmentService');
const { scheduleReminders } = require('../services/reminderService');

// All routes are mounted under /api/saas/appointments and authenticateTenant is applied in index.js

// ── 1. AVAILABILITY ──────────────────────────────────────────
router.get('/availability', async (req, res) => {
    try {
        const { serviceId, providerId, date } = req.query;
        if (!serviceId || !providerId || !date) {
            return res.status(400).json({ error: 'serviceId, providerId, and date query parameters are required.' });
        }
        const slots = await getAvailability(req.tenant.id, serviceId, providerId, new Date(date));
        res.json({ slots });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ── 2. APPOINTMENTS CRUD ─────────────────────────────────────
router.post('/', async (req, res) => {
    try {
        const appointmentData = { ...req.body, tenant_id: req.tenant.id };
        const appointment = await createAppointment(req.tenant.id, appointmentData);
        
        // Schedule automated reminders
        await scheduleReminders(req.tenant.id, appointment.id, new Date(appointment.start_time), 'whatsapp');
        
        res.status(201).json({ appointment });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.get('/', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data: appointments, error } = await db
            .from('appointments')
            .select('*, services(name, duration_minutes, color), providers(name)')
            .order('start_time', { ascending: true });

        if (error) throw error;
        res.json({ appointments: appointments || [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.put('/:id/confirm', async (req, res) => {
    try {
        await confirmAppointment(req.tenant.id, req.params.id);
        res.json({ success: true, message: 'Cita confirmada correctamente.' });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.put('/:id/cancel', async (req, res) => {
    try {
        await cancelAppointment(req.tenant.id, req.params.id);
        res.json({ success: true, message: 'Cita cancelada correctamente.' });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ── 3. SERVICES CRUD ──────────────────────────────────────────
router.get('/services', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db.from('services').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ services: data || [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/services', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db.from('services').insert(req.body).select().single();
        if (error) throw error;
        res.status(201).json({ service: data });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.put('/services/:id', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db
            .from('services')
            .update({ ...req.body, updated_at: new Date().toISOString() })
            .eq('id', req.params.id)
            .select()
            .single();
        if (error) throw error;
        res.json({ service: data });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/services/:id', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { error } = await db.from('services').delete().eq('id', req.params.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ── 4. PROVIDERS CRUD ─────────────────────────────────────────
router.get('/providers', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db.from('providers').select('*').order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ providers: data || [] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/providers', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db.from('providers').insert(req.body).select().single();
        if (error) throw error;
        res.status(201).json({ provider: data });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.put('/providers/:id', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db
            .from('providers')
            .update({ ...req.body, updated_at: new Date().toISOString() })
            .eq('id', req.params.id)
            .select()
            .single();
        if (error) throw error;
        res.json({ provider: data });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

router.delete('/providers/:id', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { error } = await db.from('providers').delete().eq('id', req.params.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ── 5. SETTINGS ──────────────────────────────────────────────
router.get('/settings', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db.from('business_settings').select('*').eq('tenant_id', req.tenant.id).maybeSingle();
        if (error) throw error;
        
        // If not exists, return default object
        const settings = data || {
            tenant_id: req.tenant.id,
            timezone: 'America/Mexico_City',
            reminder_minutes_before: [1440, 60],
            cancellation_policy: 'Favor de cancelar con al menos 2 horas de anticipación.'
        };
        res.json({ settings });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/settings', async (req, res) => {
    try {
        const db = getTenantDb(req.tenant.id);
        const { data, error } = await db
            .from('business_settings')
            .upsert({
                ...req.body,
                tenant_id: req.tenant.id,
                updated_at: new Date().toISOString()
            }, { onConflict: 'tenant_id' })
            .select()
            .single();

        if (error) throw error;
        res.json({ settings: data });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

module.exports = router;

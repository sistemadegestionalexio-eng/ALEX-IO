const express = require('express');
const router = express.Router();
const { supabase } = require('../services/supabaseClient');

// Middleware to ensure the user is authenticated and part of a tenant
const { authenticateTenant } = require('../middleware/auth'); 

// 1. Obtener la agenda del profesional
router.get('/my-appointments', authenticateTenant, async (req, res) => {
    try {
        const { date, providerId } = req.query;
        let query = supabase
            .from('appointments')
            .select(`
                *,
                services(name),
                providers(name)
            `)
            .eq('tenant_id', req.tenant.id)
            .eq('appointment_date', date || new Date().toISOString().split('T')[0])
            .order('appointment_time', { ascending: true });
        
        if (providerId) {
            query = query.eq('provider_id', providerId);
        }

        const { data, error } = await query;

        if (error) throw error;
        res.json({ appointments: data || [] });
    } catch (err) {
        console.error('[Appointments Route] Error fetching my-appointments:', err);
        res.status(500).json({ error: 'Error al obtener la agenda' });
    }
});

// 2. Marcar un paciente como No-Show
router.post('/mark-no-show/:appointmentId', authenticateTenant, async (req, res) => {
    try {
        const { appointmentId } = req.params;
        const tenantId = req.tenant.id;

        // Actualizar la cita a no_show
        const { data: updateData, error: updateError } = await supabase
            .from('appointments')
            .update({ status: 'no_show', updated_at: new Date().toISOString() })
            .eq('id', appointmentId)
            .eq('tenant_id', tenantId)
            .select()
            .single();
        
        if (updateError) throw updateError;
        
        // Registrar en el historial de asistencia del paciente
        await supabase.from('patient_attendance_history').insert({
            tenant_id: tenantId,
            patient_phone: updateData.customer_phone || updateData.patient_phone, // dependerá de la schema real
            patient_name: updateData.customer_name || updateData.patient_name,
            appointment_id: appointmentId,
            status: 'no_show'
        });

        // Verificar si superó el límite de no-shows para notificar/bloquear
        const { data: history } = await supabase
            .from('patient_attendance_history')
            .select('id')
            .eq('tenant_id', tenantId)
            .eq('patient_phone', updateData.customer_phone || updateData.patient_phone)
            .eq('status', 'no_show');

        const totalNoShows = history?.length || 0;

        res.json({ 
            success: true, 
            total_no_shows: totalNoShows,
            warning: totalNoShows >= 3 ? 'Paciente alcanzó el límite de inasistencias.' : null
        });
    } catch (err) {
        console.error('[Appointments Route] Error marking no-show:', err);
        res.status(500).json({ error: 'Error al marcar como No-Show' });
    }
});

// 3. Cancelar un turno desde el dashboard
router.post('/cancel/:appointmentId', authenticateTenant, async (req, res) => {
    try {
        const { appointmentId } = req.params;
        const { reason } = req.body;
        const tenantId = req.tenant.id;

        const { data: updateData, error: updateError } = await supabase
            .from('appointments')
            .update({ 
                status: 'cancelled', 
                cancelled_at: new Date().toISOString(),
                cancel_reason: reason || 'provider_request',
                updated_at: new Date().toISOString()
            })
            .eq('id', appointmentId)
            .eq('tenant_id', tenantId)
            .select()
            .single();
        
        if (updateError) throw updateError;
        
        // Remover alarmas
        await supabase.from('appointment_reminders')
            .delete()
            .eq('appointment_id', appointmentId)
            .catch(()=> {});

        res.json({ success: true, message: 'Cita cancelada correctamente' });
    } catch (err) {
        console.error('[Appointments Route] Error cancelling:', err);
        res.status(500).json({ error: 'Error al cancelar la cita' });
    }
});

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

// --- SERVICES CRUD ---
router.get('/services', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await supabase.from('services').select('*').eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ services: data || [] });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/services', authenticateTenant, async (req, res) => {
    try {
        const { name, duration_minutes, price, color, description } = req.body;
        const { data, error } = await supabase.from('services').insert({
            tenant_id: req.tenant.id, name, duration_minutes, price, color, description
        }).select().single();
        if (error) throw error;
        res.json({ success: true, service: data });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/services/:id', authenticateTenant, async (req, res) => {
    try {
        const { name, duration_minutes, price, color, description } = req.body;
        const { data, error } = await supabase.from('services').update({
            name, duration_minutes, price, color, description, updated_at: new Date().toISOString()
        }).eq('id', req.params.id).eq('tenant_id', req.tenant.id).select().single();
        if (error) throw error;
        res.json({ success: true, service: data });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/services/:id', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('services').delete().eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- PROVIDERS CRUD ---
router.get('/providers', authenticateTenant, async (req, res) => {
    try {
        const { data, error } = await supabase.from('providers').select('*').eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ providers: data || [] });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/providers', authenticateTenant, async (req, res) => {
    try {
        const { name, email, phone, working_hours } = req.body;
        const { data, error } = await supabase.from('providers').insert({
            tenant_id: req.tenant.id, name, email, phone, working_hours
        }).select().single();
        if (error) throw error;
        res.json({ success: true, provider: data });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/providers/:id', authenticateTenant, async (req, res) => {
    try {
        const { name, email, phone, working_hours } = req.body;
        const { data, error } = await supabase.from('providers').update({
            name, email, phone, working_hours, updated_at: new Date().toISOString()
        }).eq('id', req.params.id).eq('tenant_id', req.tenant.id).select().single();
        if (error) throw error;
        res.json({ success: true, provider: data });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/providers/:id', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('providers').delete().eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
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
    } catch (err) { res.status(500).json({ error: err.message }); }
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
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- APPOINTMENTS PUT ACTIONS ---
router.put('/:id/confirm', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('appointments').update({ status: 'confirmed', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put('/:id/cancel', authenticateTenant, async (req, res) => {
    try {
        const { error } = await supabase.from('appointments').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', req.params.id).eq('tenant_id', req.tenant.id);
        if (error) throw error;
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;

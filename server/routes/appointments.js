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

module.exports = router;

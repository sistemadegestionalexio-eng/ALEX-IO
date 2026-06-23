const { getTenantDb } = require('../utils/tenantHelper');
const { getAvailability } = require('./availabilityService');
const { createAppointment } = require('./appointmentService');
const { scheduleReminders } = require('./reminderService');

/**
 * Detects if a message contains a scheduling intent.
 */
function isBookingIntent(text = '') {
    const clean = String(text || '').trim().toLowerCase();
    const keywords = [
        'agendar cita', 'reservar mesa', 'quiero cita', 'pedir turno', 
        'agendar turno', 'hacer reserva', 'reservar cita', 'nuevo turno'
    ];
    
    // Check direct keywords
    if (keywords.some(kw => clean.includes(kw))) return true;
    
    // Check key action words
    if (clean === 'agendar' || clean === 'reservar' || clean === 'cita' || clean === 'turno') return true;
    
    return false;
}

/**
 * Fetches the active booking session for a client.
 */
async function getBookingSession(tenantId, instanceId, remoteJid) {
    const db = getTenantDb(tenantId);
    const { data, error } = await db
        .from('appointment_booking_states')
        .select('*')
        .eq('instance_id', instanceId)
        .eq('remote_jid', remoteJid)
        .maybeSingle();
        
    if (error) {
        console.error('[BookingService] Failed to load booking session:', error.message);
        return null;
    }
    return data;
}

/**
 * Basic natural language date parser (Spanish and English).
 */
function parseDateInput(text) {
    const today = new Date();
    const clean = text.trim().toLowerCase();
    
    if (clean === 'hoy' || clean === 'today') {
        return today;
    }
    if (clean === 'mañana' || clean === 'tomorrow') {
        const tomorrow = new Date(today);
        tomorrow.setDate(today.getDate() + 1);
        return tomorrow;
    }
    if (clean === 'pasado mañana') {
        const dayAfter = new Date(today);
        dayAfter.setDate(today.getDate() + 2);
        return dayAfter;
    }
    
    // Check YYYY-MM-DD or DD/MM/YYYY
    const yyyymmdd = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (yyyymmdd) {
        return new Date(Number(yyyymmdd[1]), Number(yyyymmdd[2]) - 1, Number(yyyymmdd[3]));
    }
    
    const ddmmyyyy = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (ddmmyyyy) {
        return new Date(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]) - 1, Number(ddmmyyyy[1]));
    }
    
    // Check weekdays
    const weekdays = {
        lunes: 1, monday: 1,
        martes: 2, tuesday: 2,
        miercoles: 3, miércoles: 3, wednesday: 3,
        jueves: 4, thursday: 4,
        viernes: 5, friday: 5,
        sabado: 6, sábado: 6, saturday: 6,
        domingo: 0, sunday: 0
    };
    
    for (const [day, val] of Object.entries(weekdays)) {
        if (clean.includes(day)) {
            const resultDate = new Date(today);
            let diff = val - today.getDay();
            if (diff <= 0) diff += 7; // next week
            resultDate.setDate(today.getDate() + diff);
            return resultDate;
        }
    }
    
    const parsed = new Date(text);
    if (!isNaN(parsed.getTime())) {
        return parsed;
    }
    
    return null;
}

/**
 * Handles appointment scheduling dialogue.
 */
async function handleBookingMessage(tenantId, instanceId, remoteJid, cleanText, originalText, session) {
    const db = getTenantDb(tenantId);
    const clean = cleanText.trim();

    // 1. Initial State: Create booking session
    if (!session) {
        const { data: services, error: svcErr } = await db.from('services').select('id, name, duration_minutes');
        if (svcErr || !services || services.length === 0) {
            return '¡Hola! En este momento no hay servicios configurados para agendamiento. Por favor intenta más tarde.';
        }

        // Initialize booking state
        await db.from('appointment_booking_states').insert({
            tenant_id: tenantId,
            instance_id: instanceId,
            remote_jid: remoteJid,
            current_step: 'SELECTING_SERVICE',
            customer_phone: remoteJid.split('@')[0]
        });

        let reply = '👋 ¡Hola! Con gusto te ayudo a agendar tu cita/reserva.\n\nPor favor, responde con el número del servicio que deseas:\n';
        services.forEach((s, idx) => {
            reply += `\n${idx + 1}. *${s.name}* (${s.duration_minutes} min)`;
        });
        return reply;
    }

    // 2. State Machine Routing
    const step = session.current_step;

    if (step === 'SELECTING_SERVICE') {
        const index = parseInt(clean, 10) - 1;
        const { data: services } = await db.from('services').select('id, name');
        
        if (isNaN(index) || index < 0 || index >= services.length) {
            return '⚠️ Opción inválida. Por favor, responde con el número de servicio correcto.';
        }

        const selectedService = services[index];
        const { data: providers } = await db.from('providers').select('id, name');

        if (!providers || providers.length === 0) {
            // Auto-assign to none or fail gracefully
            return 'Lo sentimos, no hay especialistas o proveedores registrados. Contacta al soporte.';
        }

        // Update session to SELECTING_PROVIDER
        await db.from('appointment_booking_states').update({
            current_step: 'SELECTING_PROVIDER',
            service_id: selectedService.id,
            updated_at: new Date().toISOString()
        }).eq('id', session.id);

        let reply = `Excelente elección: *${selectedService.name}*.\n\nAhora, por favor indica con el número qué especialista prefieres:\n`;
        providers.forEach((p, idx) => {
            reply += `\n${idx + 1}. *${p.name}*`;
        });
        return reply;
    }

    if (step === 'SELECTING_PROVIDER') {
        const index = parseInt(clean, 10) - 1;
        const { data: providers } = await db.from('providers').select('id, name');

        if (isNaN(index) || index < 0 || index >= providers.length) {
            return '⚠️ Opción inválida. Por favor, selecciona el número de especialista correcto.';
        }

        const selectedProvider = providers[index];

        // Update session to SELECTING_DATE
        await db.from('appointment_booking_states').update({
            current_step: 'SELECTING_DATE',
            provider_id: selectedProvider.id,
            updated_at: new Date().toISOString()
        }).eq('id', session.id);

        return `Especialista: *${selectedProvider.name}*.\n\n¿Para qué fecha deseas agendar?\n_(Escribe: 'hoy', 'mañana', 'el viernes', o una fecha como DD/MM/AAAA)_`;
    }

    if (step === 'SELECTING_DATE') {
        const date = parseDateInput(originalText);
        if (!date) {
            return '⚠️ No pude entender la fecha. Intenta escribiendo algo como: "mañana", "el lunes" o "2026-06-25".';
        }

        // Format to Date string
        const dateStr = date.toISOString().split('T')[0];

        try {
            const slots = await getAvailability(tenantId, session.service_id, session.provider_id, date);
            if (!slots || slots.length === 0) {
                return `😔 Lo sentimos, no quedan horarios disponibles para el día ${date.toLocaleDateString('es-MX')}. Por favor escribe otra fecha.`;
            }

            // Save slots in cache state and update to SELECTING_SLOT
            await db.from('appointment_booking_states').update({
                current_step: 'SELECTING_SLOT',
                booking_date: dateStr,
                slots: JSON.stringify(slots),
                updated_at: new Date().toISOString()
            }).eq('id', session.id);

            let reply = `📅 Horarios disponibles para el *${date.toLocaleDateString('es-MX')}*:\n`;
            slots.forEach((s, idx) => {
                const timeStr = new Date(s.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
                reply += `\n${idx + 1}. *${timeStr}*`;
            });
            reply += '\n\nResponde con el número de tu preferencia para reservar.';
            return reply;
        } catch (err) {
            console.error('[BookingService] Availability error:', err.message);
            return 'Ocurrió un error al buscar disponibilidad. Intenta nuevamente escribiendo una fecha.';
        }
    }

    if (step === 'SELECTING_SLOT') {
        const index = parseInt(clean, 10) - 1;
        const slots = Array.isArray(session.slots) ? session.slots : JSON.parse(session.slots || '[]');

        if (isNaN(index) || index < 0 || index >= slots.length) {
            return '⚠️ Opción inválida. Responde con el número del horario deseado.';
        }

        const chosenSlot = slots[index];
        const { data: service } = await db.from('services').select('name').eq('id', session.service_id).single();
        const { data: provider } = await db.from('providers').select('name').eq('id', session.provider_id).single();

        // Update state to CONFIRMING
        await db.from('appointment_booking_states').update({
            current_step: 'CONFIRMING',
            start_time: chosenSlot.start,
            end_time: chosenSlot.end,
            updated_at: new Date().toISOString()
        }).eq('id', session.id);

        const timeStr = new Date(chosenSlot.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
        const dateFormatted = new Date(chosenSlot.start).toLocaleDateString('es-MX');

        return `📝 *Por favor confirma los detalles de tu reserva:*\n\n` +
               `• Servicio: *${service?.name}*\n` +
               `• Especialista: *${provider?.name}*\n` +
               `• Fecha: *${dateFormatted}*\n` +
               `• Horario: *${timeStr}*\n\n` +
               `¿Es correcto? Responde *SÍ* para confirmar o *NO* para cancelar.`;
    }

    if (step === 'CONFIRMING') {
        if (clean === 'si' || clean === 'sí' || clean === 'yes' || clean === 'confirmar') {
            try {
                // Fetch service duration
                const { data: service } = await db.from('services').select('duration_minutes').eq('id', session.service_id).single();

                // Create appointment
                const apt = await createAppointment(tenantId, {
                    service_id: session.service_id,
                    provider_id: session.provider_id,
                    start_time: session.start_time,
                    duration_minutes: service?.duration_minutes || 30,
                    customer_name: session.customer_name || 'Cliente Chat',
                    customer_phone: session.customer_phone,
                    instance_id: instanceId,
                    notes: 'Agendado automáticamente vía bot conversacional.'
                });

                // Schedule automated reminders
                await scheduleReminders(tenantId, apt.id, new Date(session.start_time), 'whatsapp');

                // Delete booking state (session finished)
                await db.from('appointment_booking_states').delete().eq('id', session.id);

                return `✅ *¡Cita confirmada con éxito!* Recuerda que puedes cancelar avisando con anticipación. ¡Te esperamos!`;
            } catch (err) {
                console.error('[BookingService] Confirm failed:', err.message);
                return 'Lo siento, no pude confirmar la cita en este momento. Inténtalo de nuevo más tarde.';
            }
        }

        if (clean === 'no' || clean === 'cancelar') {
            // Delete booking state
            await db.from('appointment_booking_states').delete().eq('id', session.id);
            return '❌ Agendamiento cancelado. ¿Hay alguna otra consulta que desees realizar?';
        }

        return '⚠️ Por favor responde *SÍ* para confirmar o *NO* para cancelar la cita.';
    }

    return 'Lo siento, no entendí tu respuesta. Por favor vuelve a intentarlo.';
}

module.exports = {
    isBookingIntent,
    getBookingSession,
    handleBookingMessage
};

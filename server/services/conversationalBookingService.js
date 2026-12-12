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
    
    if (keywords.some(kw => clean.includes(kw))) return true;
    if (clean === 'agendar' || clean === 'reservar' || clean === 'cita' || clean === 'turno') return true;
    
    // Check modification intents too
    if (detectModificationIntent(text)) return true;

    return false;
}

function detectModificationIntent(message) {
    const text = (message || '').toLowerCase();
    const cancelKeywords = [
        'cancelar', 'cancelar mi turno', 'cancelar cita', 
        'no podré ir', 'no puedo ir', 'anular turno', 'borrar turno'
    ];
    const rescheduleKeywords = [
        'cambiar turno', 'reprogramar', 'mover mi cita', 
        'cambiar la hora', 'cambiar fecha', 'reagendar'
    ];

    if (cancelKeywords.some(k => text.includes(k))) return 'cancel';
    if (rescheduleKeywords.some(k => text.includes(k))) return 'reschedule';
    return null;
}

// CT1 (12 dic 2026): desde el 13 julio 2026 esta máquina de menús ya no
// se puede disparar por palabra clave (`isBookingIntent` quedó sin
// llamadores reales, ver messageRouter.js/whatsappSaas.js -- el
// agendamiento nuevo es 100% function calling vía alexBrain.js). Por lo
// tanto NINGUNA fila nueva de `appointment_booking_states` puede
// aparecer -- cualquier fila que siga ahí es, por definición, una
// conversación de agendamiento real que quedó abandonada. Sin este
// corte, `getBookingSession` la seguía sirviendo para siempre: un
// cliente que abandonó un turno hace semanas y vuelve a escribir algo
// sin relación quedaba atrapado respondiéndole al menú numérico muerto
// en vez de a la IA real. 24hs es generoso para una conversación de
// agendamiento real (normalmente dura minutos); pasado eso, se borra la
// fila y se la trata como si no existiera.
const BOOKING_SESSION_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Fetches the active booking session for a client. Devuelve null (y
 * borra la fila) si la sesión quedó abandonada hace más de 24hs -- ver
 * CT1 arriba.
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
    if (!data) return null;

    const updatedAt = new Date(data.updated_at || data.created_at).getTime();
    if (Number.isFinite(updatedAt) && Date.now() - updatedAt > BOOKING_SESSION_STALE_MS) {
        console.log(`[BookingService] Sesión de agendamiento abandonada (>24hs) para ${remoteJid}, se descarta.`);
        const { error: delError } = await db
            .from('appointment_booking_states')
            .delete()
            .eq('instance_id', instanceId)
            .eq('remote_jid', remoteJid);
        if (delError) {
            console.error('[BookingService] No se pudo borrar la sesión abandonada:', delError.message);
        }
        return null;
    }

    return data;
}

async function saveBookingState(db, tenantId, remoteJid, instanceId, data) {
    const { data: existing } = await db.from('appointment_booking_states')
        .select('id').eq('instance_id', instanceId).eq('remote_jid', remoteJid).maybeSingle();

    const payload = {
        tenant_id: tenantId,
        instance_id: instanceId,
        remote_jid: remoteJid,
        customer_phone: remoteJid.split('@')[0],
        ...data,
        updated_at: new Date().toISOString()
    };

    // 10 dic 2026 (A18): antes esto no chequeaba el error en ninguna de las
    // 2 ramas -- si el write fallaba, la función volvía igual y el caller
    // (startCancelFlow/startRescheduleFlow) le contestaba al cliente como
    // si el estado hubiera avanzado, cuando en la base seguía en el paso
    // anterior. El próximo mensaje del cliente se interpreta contra ese
    // estado viejo -- desincronización, no pérdida de datos.
    const { error } = existing
        ? await db.from('appointment_booking_states').update(payload).eq('id', existing.id)
        : await db.from('appointment_booking_states').insert(payload);
    if (error) {
        console.error('[BookingService] Failed to save booking state:', error.message);
        return false;
    }
    return true;
}

/**
 * Actualiza `appointment_booking_states` por id (pasos intermedios del
 * flujo, cuando ya existe la sesión) y chequea el error -- ver el mismo
 * fix en saveBookingState() arriba. Usado en vez de llamar
 * `.update().eq('id', ...)` suelto en cada paso de handleBookingMessage.
 */
async function updateBookingStep(db, sessionId, fields) {
    const { error } = await db.from('appointment_booking_states').update(fields).eq('id', sessionId);
    if (error) {
        console.error('[BookingService] Failed to update booking step:', error.message);
        return false;
    }
    return true;
}

const STATE_SAVE_FAILED_MSG = 'Hubo un problema guardando tu respuesta. Por favor intentá de nuevo en un momento.';

function formatDate(isoString) {
    if (!isoString) return '';
    return new Date(isoString).toLocaleDateString('es-MX');
}

/**
 * Basic natural language date parser.
 */
function parseDateInput(text) {
    const today = new Date();
    const clean = text.trim().toLowerCase();
    
    if (clean === 'hoy' || clean === 'today') return today;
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
    
    const yyyymmdd = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (yyyymmdd) return new Date(Number(yyyymmdd[1]), Number(yyyymmdd[2]) - 1, Number(yyyymmdd[3]));
    
    const ddmmyyyy = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (ddmmyyyy) return new Date(Number(ddmmyyyy[3]), Number(ddmmyyyy[2]) - 1, Number(ddmmyyyy[1]));
    
    const weekdays = {
        lunes: 1, monday: 1, martes: 2, tuesday: 2, miercoles: 3, miércoles: 3, wednesday: 3,
        jueves: 4, thursday: 4, viernes: 5, friday: 5, sabado: 6, sábado: 6, saturday: 6, domingo: 0, sunday: 0
    };
    for (const [day, val] of Object.entries(weekdays)) {
        if (clean.includes(day)) {
            const resultDate = new Date(today);
            let diff = val - today.getDay();
            if (diff <= 0) diff += 7;
            resultDate.setDate(today.getDate() + diff);
            return resultDate;
        }
    }
    
    const parsed = new Date(text);
    if (!isNaN(parsed.getTime())) return parsed;
    return null;
}

async function startCancelFlow(db, phone, tenantId, instanceId, remoteJid) {
    // Buscar citas futuras de este teléfono
    const { data: appointments } = await db
        .from('appointments')
        .select(`
            id, appointment_date, appointment_time, 
            provider_id,
            providers(name), 
            services(name)
        `)
        .eq('tenant_id', tenantId)
        .eq('customer_phone', phone)
        .eq('status', 'confirmed')
        .gte('appointment_date', new Date().toISOString().split('T')[0])
        .order('appointment_date', { ascending: true });

    if (!appointments || appointments.length === 0) {
        return 'No encontré turnos futuros a tu nombre. Si crees que es un error, contactanos directamente.';
    }

    if (appointments.length === 1) {
        const apt = appointments[0];
        const saved = await saveBookingState(db, tenantId, remoteJid, instanceId, {
            current_step: 'CANCEL_CONFIRMING',
            target_appointment_id: apt.id,
            provider_id: apt.provider_id
        });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        return `Tenés un turno el ${formatDate(apt.appointment_date)} a las ${apt.appointment_time} con ${apt.providers?.name} (${apt.services?.name}).\n\n¿Confirmás que querés cancelarlo? Respondé SÍ o NO.`;
    }

    const list = appointments.map((apt, i) =>
        `${i + 1}. ${formatDate(apt.appointment_date)} ${apt.appointment_time} - ${apt.providers?.name} (${apt.services?.name})`
    ).join('\n');

    const saved = await saveBookingState(db, tenantId, remoteJid, instanceId, {
        current_step: 'CANCEL_SELECTING_APPOINTMENT',
        slots: JSON.stringify(appointments.map(a => a.id)) // Usamos slots como arreglo de IDs temporalmente
    });
    if (!saved) return STATE_SAVE_FAILED_MSG;

    return `Tenés varios turnos próximos:\n\n${list}\n\n¿Cuál querés cancelar? Respondé con el número.`;
}

async function startRescheduleFlow(db, phone, tenantId, instanceId, remoteJid) {
    const { data: appointments } = await db
        .from('appointments')
        .select('id, appointment_date, appointment_time, provider_id, services(name), providers(name)')
        .eq('tenant_id', tenantId)
        .eq('customer_phone', phone)
        .eq('status', 'confirmed')
        .gte('appointment_date', new Date().toISOString().split('T')[0])
        .order('appointment_date', { ascending: true });

    if (!appointments || appointments.length === 0) {
        return 'No encontré turnos futuros a tu nombre para reprogramar. Si querés un nuevo turno escribime "agendar turno".';
    }

    if (appointments.length === 1) {
        const apt = appointments[0];
        const saved = await saveBookingState(db, tenantId, remoteJid, instanceId, {
            current_step: 'RESCHEDULE_SELECTING_DATE',
            target_appointment_id: apt.id,
            provider_id: apt.provider_id
        });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        return `Vamos a reprogramar tu turno del ${formatDate(apt.appointment_date)} a las ${apt.appointment_time} con ${apt.providers?.name}.\n\n¿Para qué nueva fecha deseas agendar? (Ej. "mañana", "el lunes" o "2026-10-15")`;
    }

    const list = appointments.map((apt, i) =>
        `${i + 1}. ${formatDate(apt.appointment_date)} ${apt.appointment_time} - ${apt.providers?.name} (${apt.services?.name})`
    ).join('\n');

    const saved = await saveBookingState(db, tenantId, remoteJid, instanceId, {
        current_step: 'RESCHEDULE_SELECTING_APPOINTMENT',
        slots: JSON.stringify(appointments.map(a => a.id))
    });
    if (!saved) return STATE_SAVE_FAILED_MSG;

    return `Tenés varios turnos próximos:\n\n${list}\n\n¿Cuál querés reprogramar? Respondé con el número.`;
}

async function canModifyAppointment(db, appointmentId, providerId, tenantId, action) {
    const { data: apt } = await db.from('appointments').select('appointment_date, appointment_time').eq('id', appointmentId).single();
    if (!apt) return { allowed: false, message: 'Turno no encontrado.' };

    const { data: rules } = await db.from('provider_booking_rules').select('*').eq('provider_id', providerId).eq('tenant_id', tenantId).maybeSingle();

    const minHours = action === 'cancel' ? (rules?.min_hours_to_cancel || 24) : (rules?.min_hours_to_reschedule || 24);
    const appointmentDateTime = new Date(`${apt.appointment_date}T${apt.appointment_time}`);
    const hoursUntil = (appointmentDateTime - new Date()) / (1000 * 60 * 60);

    if (hoursUntil < minHours) {
        return { 
            allowed: false, 
            message: `Lo siento, este turno es en menos de ${minHours} horas y no se puede ${action === 'cancel' ? 'cancelar' : 'reprogramar'} automáticamente. Por favor contactanos directamente si es urgente.`
        };
    }
    return { allowed: true };
}

async function executeCancellation(db, appointmentId, tenantId, reason = 'patient_request') {
    const { data: apt, error } = await db
        .from('appointments')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancel_reason: reason })
        .eq('id', appointmentId)
        .eq('tenant_id', tenantId)
        .select()
        .single();
    if (error) throw error;

    // 10 dic 2026 (A18): .catch(()=>{}) no atrapa un error resuelto por
    // Postgrest ({error}, no una excepción) -- quedaba tragado en
    // silencio igual. Bajo riesgo (historial/notificación, no bloquea la
    // cancelación en sí, que ya se confirmó arriba), pero se loguea para
    // que quede rastro.
    const { error: remErr } = await db.from('appointment_reminders').delete().eq('appointment_id', appointmentId);
    if (remErr) console.error('[BookingService] No se pudieron borrar los recordatorios al cancelar:', remErr.message);

    const { error: histErr } = await db.from('patient_attendance_history').insert({
        tenant_id: tenantId,
        patient_phone: apt.customer_phone,
        patient_name: apt.customer_name,
        appointment_id: appointmentId,
        status: 'cancelled_ok',
    });
    if (histErr) console.error('[BookingService] No se pudo guardar el historial de cancelación:', histErr.message);

    const { error: notifErr } = await db.from('provider_notifications').insert({
        tenant_id: tenantId,
        provider_id: apt.provider_id,
        appointment_id: appointmentId,
        type: 'cancellation',
        message: `${apt.customer_name} canceló su turno del ${apt.appointment_date} a las ${apt.appointment_time}`,
    });
    if (notifErr) console.error('[BookingService] No se pudo notificar al proveedor de la cancelación:', notifErr.message);

    return apt;
}

/**
 * Handles appointment scheduling dialogue.
 */
async function handleBookingMessage(tenantId, instanceId, remoteJid, cleanText, originalText, session) {
    const db = getTenantDb(tenantId);
    const clean = cleanText.trim();
    const phone = remoteJid.split('@')[0];
    const modIntent = detectModificationIntent(cleanText);

    // Initial check for intent override (Cancel or Reschedule)
    if (modIntent && (!session || session.current_step === 'IDLE' || session.current_step.startsWith('SELECTING'))) {
        if (modIntent === 'cancel') {
            return await startCancelFlow(db, phone, tenantId, instanceId, remoteJid);
        }
        if (modIntent === 'reschedule') {
            return await startRescheduleFlow(db, phone, tenantId, instanceId, remoteJid);
        }
    }

    if (!session) {
        const { data: services, error: svcErr } = await db.from('services').select('id, name, duration_minutes');
        if (svcErr || !services || services.length === 0) {
            return '¡Hola! En este momento no hay servicios configurados para agendamiento. Por favor intenta más tarde.';
        }
        const { error: startErr } = await db.from('appointment_booking_states').insert({
            tenant_id: tenantId, instance_id: instanceId, remote_jid: remoteJid,
            current_step: 'SELECTING_SERVICE', customer_phone: phone
        });
        if (startErr) {
            console.error('[BookingService] Failed to start booking session:', startErr.message);
            return STATE_SAVE_FAILED_MSG;
        }
        let reply = '👋 ¡Hola! Con gusto te ayudo a agendar tu cita/reserva.\n\nPor favor, responde con el número del servicio que deseas:\n';
        services.forEach((s, idx) => { reply += `\n${idx + 1}. *${s.name}* (${s.duration_minutes} min)`; });
        return reply;
    }

    const step = session.current_step;

    // --- CANCEL FLOW ---
    if (step === 'CANCEL_SELECTING_APPOINTMENT') {
        const index = parseInt(clean, 10) - 1;
        const aptIds = JSON.parse(session.slots || '[]');
        if (isNaN(index) || index < 0 || index >= aptIds.length) return '⚠️ Opción inválida. Responde con el número del turno.';
        
        const aptId = aptIds[index];
        const { data: apt } = await db.from('appointments').select('provider_id, appointment_date, appointment_time, providers(name), services(name)').eq('id', aptId).single();

        const saved = await updateBookingStep(db, session.id, { current_step: 'CANCEL_CONFIRMING', target_appointment_id: aptId, provider_id: apt.provider_id });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        return `Elegiste el turno del ${formatDate(apt.appointment_date)} a las ${apt.appointment_time} con ${apt.providers?.name} (${apt.services?.name}).\n\n¿Confirmás que querés cancelarlo? Respondé SÍ o NO.`;
    }

    if (step === 'CANCEL_CONFIRMING') {
        if (clean === 'si' || clean === 'sí' || clean === 'yes' || clean === 'confirmar') {
            const modCheck = await canModifyAppointment(db, session.target_appointment_id, session.provider_id, tenantId, 'cancel');
            if (!modCheck.allowed) {
                await db.from('appointment_booking_states').delete().eq('id', session.id);
                return modCheck.message;
            }
            await executeCancellation(db, session.target_appointment_id, tenantId);
            await db.from('appointment_booking_states').delete().eq('id', session.id);
            return '✅ Tu turno ha sido cancelado exitosamente.';
        }
        if (clean === 'no') {
            await db.from('appointment_booking_states').delete().eq('id', session.id);
            return 'Entendido. Mantenemos tu turno agendado.';
        }
        return '⚠️ Por favor responde *SÍ* para cancelar o *NO* para mantener tu turno.';
    }

    // --- RESCHEDULE FLOW ---
    if (step === 'RESCHEDULE_SELECTING_APPOINTMENT') {
        const index = parseInt(clean, 10) - 1;
        const aptIds = JSON.parse(session.slots || '[]');
        if (isNaN(index) || index < 0 || index >= aptIds.length) return '⚠️ Opción inválida. Responde con el número del turno.';
        
        const aptId = aptIds[index];
        const { data: apt } = await db.from('appointments').select('provider_id, service_id, appointment_date, appointment_time, providers(name)').eq('id', aptId).single();

        const saved = await updateBookingStep(db, session.id, {
            current_step: 'RESCHEDULE_SELECTING_DATE',
            target_appointment_id: aptId,
            provider_id: apt.provider_id,
            service_id: apt.service_id
        });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        return `Vamos a reprogramar tu turno del ${formatDate(apt.appointment_date)} a las ${apt.appointment_time} con ${apt.providers?.name}.\n\n¿Para qué nueva fecha deseas agendar?`;
    }

    if (step === 'RESCHEDULE_SELECTING_DATE') {
        const date = parseDateInput(originalText);
        if (!date) return '⚠️ No pude entender la fecha. Intenta escribiendo algo como: "mañana", "el lunes" o "2026-06-25".';

        const modCheck = await canModifyAppointment(db, session.target_appointment_id, session.provider_id, tenantId, 'reschedule');
        if (!modCheck.allowed) {
            await db.from('appointment_booking_states').delete().eq('id', session.id);
            return modCheck.message;
        }

        const dateStr = date.toISOString().split('T')[0];
        try {
            // Reutiliza la función original
            const slots = await getAvailability(tenantId, session.service_id, session.provider_id, date);
            if (!slots || slots.length === 0) return `😔 No hay horarios disponibles para el día ${date.toLocaleDateString('es-MX')}. Por favor escribe otra fecha.`;

            const saved = await updateBookingStep(db, session.id, {
                current_step: 'RESCHEDULE_SELECTING_SLOT',
                booking_date: dateStr,
                slots: JSON.stringify(slots),
                updated_at: new Date().toISOString()
            });
            if (!saved) return STATE_SAVE_FAILED_MSG;

            let reply = `📅 Horarios disponibles para el *${date.toLocaleDateString('es-MX')}*:\n`;
            slots.forEach((s, idx) => {
                const timeStr = new Date(s.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
                reply += `\n${idx + 1}. *${timeStr}*`;
            });
            reply += '\n\nResponde con el número para elegir el nuevo horario.';
            return reply;
        } catch (err) {
            return 'Ocurrió un error al buscar disponibilidad. Intenta nuevamente.';
        }
    }

    if (step === 'RESCHEDULE_SELECTING_SLOT') {
        const index = parseInt(clean, 10) - 1;
        const slots = Array.isArray(session.slots) ? session.slots : JSON.parse(session.slots || '[]');
        if (isNaN(index) || index < 0 || index >= slots.length) return '⚠️ Opción inválida. Responde con el número del horario deseado.';

        const chosenSlot = slots[index];
        const newDate = chosenSlot.start.split('T')[0];
        const newTimeStr = new Date(chosenSlot.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
        // The DB might expect HH:MM:SS format
        const newTime = chosenSlot.start.split('T')[1].substring(0, 8); 

        try {
            // Execute the reschedule logically
            const { data: oldApt } = await db.from('appointments').select('*').eq('id', session.target_appointment_id).single();

            const { data: updated, error } = await db.from('appointments').update({
                appointment_date: newDate,
                appointment_time: newTime,
                status: 'confirmed',
                rescheduled_from: oldApt.appointment_date + ' ' + oldApt.appointment_time,
                updated_at: new Date().toISOString()
            }).eq('id', session.target_appointment_id).eq('tenant_id', tenantId).select().single();

            if (error) {
                if (error.code === '23505') return 'Ese horario ya no está disponible. Por favor elegí otra fecha/horario.';
                throw error;
            }

            const { error: remErr } = await db.from('appointment_reminders').delete().eq('appointment_id', session.target_appointment_id);
            if (remErr) console.error('[BookingService] No se pudieron borrar los recordatorios al reprogramar:', remErr.message);
            await scheduleReminders(tenantId, session.target_appointment_id, new Date(chosenSlot.start), 'whatsapp');

            const { error: notifErr } = await db.from('provider_notifications').insert({
                tenant_id: tenantId, provider_id: oldApt.provider_id, appointment_id: session.target_appointment_id,
                type: 'reschedule',
                message: `${oldApt.customer_name} movió su turno del ${oldApt.appointment_date} al ${newDate} ${newTimeStr}`,
            });
            if (notifErr) console.error('[BookingService] No se pudo notificar al proveedor de la reprogramación:', notifErr.message);

            await db.from('appointment_booking_states').delete().eq('id', session.id);
            return `🔄 *¡Turno reprogramado exitosamente!*\n\nTu nueva fecha es el ${newDate} a las ${newTimeStr}. ¡Te esperamos!`;
        } catch (err) {
            console.error('[BookingService] Reschedule error:', err);
            return 'Hubo un problema al actualizar tu cita. Por favor intenta más tarde.';
        }
    }

    // --- CREATE FLOW (Existing logic) ---
    if (step === 'SELECTING_SERVICE') {
        const index = parseInt(clean, 10) - 1;
        const { data: services } = await db.from('services').select('id, name');
        if (isNaN(index) || index < 0 || index >= services.length) return '⚠️ Opción inválida. Por favor, responde con el número de servicio correcto.';
        const selectedService = services[index];
        const { data: providers } = await db.from('providers').select('id, name');
        if (!providers || providers.length === 0) return 'Lo sentimos, no hay especialistas registrados.';
        const saved = await updateBookingStep(db, session.id, { current_step: 'SELECTING_PROVIDER', service_id: selectedService.id, updated_at: new Date().toISOString() });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        let reply = `Excelente elección: *${selectedService.name}*.\n\nAhora, por favor indica con el número qué especialista prefieres:\n`;
        providers.forEach((p, idx) => { reply += `\n${idx + 1}. *${p.name}*`; });
        return reply;
    }

    if (step === 'SELECTING_PROVIDER') {
        const index = parseInt(clean, 10) - 1;
        const { data: providers } = await db.from('providers').select('id, name');
        if (isNaN(index) || index < 0 || index >= providers.length) return '⚠️ Opción inválida. Por favor, selecciona el número de especialista correcto.';
        const selectedProvider = providers[index];
        const saved = await updateBookingStep(db, session.id, { current_step: 'SELECTING_DATE', provider_id: selectedProvider.id, updated_at: new Date().toISOString() });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        return `Especialista: *${selectedProvider.name}*.\n\n¿Para qué fecha deseas agendar?\n_(Escribe: 'hoy', 'mañana', 'el viernes', o una fecha como DD/MM/AAAA)_`;
    }

    if (step === 'SELECTING_DATE') {
        const date = parseDateInput(originalText);
        if (!date) return '⚠️ No pude entender la fecha. Intenta escribiendo algo como: "mañana", "el lunes" o "2026-06-25".';
        const dateStr = date.toISOString().split('T')[0];
        try {
            const slots = await getAvailability(tenantId, session.service_id, session.provider_id, date);
            if (!slots || slots.length === 0) return `😔 Lo sentimos, no quedan horarios disponibles para el día ${date.toLocaleDateString('es-MX')}. Por favor escribe otra fecha.`;
            const saved = await updateBookingStep(db, session.id, { current_step: 'SELECTING_SLOT', booking_date: dateStr, slots: JSON.stringify(slots), updated_at: new Date().toISOString() });
            if (!saved) return STATE_SAVE_FAILED_MSG;
            let reply = `📅 Horarios disponibles para el *${date.toLocaleDateString('es-MX')}*:\n`;
            slots.forEach((s, idx) => {
                const timeStr = new Date(s.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
                reply += `\n${idx + 1}. *${timeStr}*`;
            });
            reply += '\n\nResponde con el número de tu preferencia para reservar.';
            return reply;
        } catch (err) {
            return 'Ocurrió un error al buscar disponibilidad. Intenta nuevamente.';
        }
    }

    if (step === 'SELECTING_SLOT') {
        const index = parseInt(clean, 10) - 1;
        const slots = Array.isArray(session.slots) ? session.slots : JSON.parse(session.slots || '[]');
        if (isNaN(index) || index < 0 || index >= slots.length) return '⚠️ Opción inválida. Responde con el número del horario deseado.';
        const chosenSlot = slots[index];
        const { data: service } = await db.from('services').select('name').eq('id', session.service_id).single();
        const { data: provider } = await db.from('providers').select('name').eq('id', session.provider_id).single();
        const saved = await updateBookingStep(db, session.id, { current_step: 'CONFIRMING', start_time: chosenSlot.start, end_time: chosenSlot.end, updated_at: new Date().toISOString() });
        if (!saved) return STATE_SAVE_FAILED_MSG;
        const timeStr = new Date(chosenSlot.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
        const dateFormatted = new Date(chosenSlot.start).toLocaleDateString('es-MX');
        return `📝 *Por favor confirma los detalles de tu reserva:*\n\n• Servicio: *${service?.name}*\n• Especialista: *${provider?.name}*\n• Fecha: *${dateFormatted}*\n• Horario: *${timeStr}*\n\n¿Es correcto? Responde *SÍ* para confirmar o *NO* para cancelar.`;
    }

    if (step === 'CONFIRMING') {
        if (clean === 'si' || clean === 'sí' || clean === 'yes' || clean === 'confirmar') {
            try {
                const { data: service } = await db.from('services').select('duration_minutes').eq('id', session.service_id).single();
                
                // Add error handling around appointment creation since we added UNIQUE constraint
                const apt = await createAppointment(tenantId, {
                    service_id: session.service_id, provider_id: session.provider_id, start_time: session.start_time,
                    duration_minutes: service?.duration_minutes || 30,
                    customer_name: session.customer_name || 'Cliente Chat', customer_phone: phone, instance_id: instanceId,
                    notes: 'Agendado automáticamente vía bot conversacional.'
                });

                await scheduleReminders(tenantId, apt.id, new Date(session.start_time), 'whatsapp');
                await db.from('appointment_booking_states').delete().eq('id', session.id);
                return `✅ *¡Cita confirmada con éxito!* Recuerda que puedes cancelar avisando con anticipación. ¡Te esperamos!`;
            } catch (err) {
                // Check if it's the unique constraint violation
                if (err.message && err.message.includes('unique constraint') || (err.code && err.code === '23505')) {
                    return '❌ Lo sentimos, alguien más acaba de reservar ese horario. Por favor, intenta de nuevo escribiendo "agendar turno".';
                }
                console.error('[BookingService] Confirm failed:', err.message);
                return 'Lo siento, no pude confirmar la cita en este momento. Inténtalo de nuevo más tarde.';
            }
        }
        if (clean === 'no' || clean === 'cancelar') {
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

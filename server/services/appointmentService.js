const { getTenantDb } = require('../utils/tenantHelper');
const { createNotification } = require('./notificationService');

/**
 * Creates a new appointment, ensuring there is no scheduling conflict.
 * Also synchronizes the client with the CRM (leads) table.
 * 
 * @param {string} tenantId - Tenant identifier
 * @param {Object} data - Appointment data
 * @returns {Promise<Object>} Newly created appointment
 */
async function createAppointment(tenantId, data) {
    const {
        service_id,
        provider_id,
        start_time,
        customer_name,
        customer_phone,
        customer_email,
        instance_id,
        notes,
        idempotency_key
    } = data;

    if (!tenantId || !service_id || !provider_id || !start_time || !customer_name || !customer_phone || !instance_id) {
        throw new Error('Missing required fields for appointment creation.');
    }

    const db = getTenantDb(tenantId);

    // 5 nov 2026 (plan Jarvis, Fase 1): si un caller (Jarvis u otro)
    // reintenta la misma solicitud por timeout, devolver el turno ya
    // creado en vez de duplicarlo -- mismo criterio de idempotencia que
    // las 4 IAs consultadas marcaron como no negociable.
    if (idempotency_key) {
        const { data: existing } = await db
            .from('appointments')
            .select('*, services(name), providers(name)')
            .eq('idempotency_key', idempotency_key)
            .maybeSingle();
        if (existing) return existing;
    }

    // 1. Fetch service to get duration
    const { data: service, error: svcError } = await db.from('services').select('*').eq('id', service_id).single();
    if (svcError || !service) {
        throw new Error(`Service not found: ${svcError?.message || 'invalid id'}`);
    }

    const duration = service.duration_minutes || 30;
    const bufferMs = (service.buffer_minutes || 0) * 60 * 1000;
    const start = new Date(start_time);
    const end = new Date(start.getTime() + duration * 60 * 1000);

    // 17 nov 2026 (CT2, tolerancia agregada 18 nov por verdict del dueño):
    // sin esto, un "el lunes" mal interpretado por la IA agenda en el
    // pasado y el turno nace muerto. Tolerancia de 5 minutos porque
    // rechazar "ahora" es rechazar un walk-in real (ej. barbería) y además
    // el chequeo es sensible al desfasaje de reloj entre cliente y servidor.
    const PAST_APPOINTMENT_TOLERANCE_MS = 5 * 60 * 1000;
    if (start.getTime() < Date.now() - PAST_APPOINTMENT_TOLERANCE_MS) {
        throw new Error('No se puede agendar un turno en el pasado. Elegí una fecha futura.');
    }

    // 1bis. Feriado/vacaciones puntual del profesional (6 nov 2026) --
    // chequeo defensivo acá también, no solo en availabilityService.js,
    // para que un caller que agende "a ciegas" (IA, API externa con
    // datetime ya decidido) no pueda pisar un día marcado como no laborable.
    const { data: provider } = await db.from('providers').select('schedule_exceptions').eq('id', provider_id).maybeSingle();
    const exceptions = Array.isArray(provider?.schedule_exceptions) ? provider.schedule_exceptions : [];
    const dateKey = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    if (exceptions.some(ex => ex && ex.date === dateKey)) {
        throw new Error('El profesional no trabaja ese día (feriado/vacaciones). Elegí otra fecha.');
    }

    // 2. Validate conflict (ensure no overlap exists) -- la ventana ocupada
    // de cada turno existente se extiende por el buffer de limpieza del
    // servicio (end_time + buffer > start  <=>  end_time > start - buffer,
    // despejado así para poder usarlo directo en el filtro), mismo
    // criterio que availabilityService.js.
    const { data: overlapping, error: conflictError } = await db
        .from('appointments')
        .select('id')
        .eq('provider_id', provider_id)
        .neq('status', 'cancelled')
        .lt('start_time', end.toISOString())
        .gt('end_time', new Date(start.getTime() - bufferMs).toISOString());

    if (conflictError) {
        throw new Error(`Conflict validation failed: ${conflictError.message}`);
    }

    if (overlapping && overlapping.length > 0) {
        throw new Error('The selected slot is already booked. Please choose another time.');
    }

    // 3. Insert appointment record -- el sync con el CRM (abajo) se hace
    // DESPUÉS de insertar con éxito (6 nov 2026, gap #1 del informe
    // enterprise de citas): antes se creaba/actualizaba el lead ANTES de
    // insertar el turno, así que un conflicto detectado recién en el INSERT
    // (ej. el EXCLUDE constraint, 23P01) dejaba un contacto de CRM creado
    // para una reserva que nunca existió. No es una transacción real de
    // Postgres (seguiría sin serlo), pero elimina el caso dañino real sin
    // necesitar un RPC nuevo.
    const { data: appointment, error: insertError } = await db
        .from('appointments')
        .insert({
            instance_id,
            service_id,
            provider_id,
            customer_id: null,
            start_time: start.toISOString(),
            end_time: end.toISOString(),
            status: 'pending',
            customer_name,
            customer_phone,
            customer_email: customer_email || null,
            notes: notes || null,
            idempotency_key: idempotency_key || null
        })
        .select('*, services(name), providers(name)')
        .single();

    if (insertError) {
        // 5 nov 2026: red de seguridad real contra el race condition del
        // SELECT de conflicto de arriba -- dos requests simultaneas para
        // el mismo horario pueden pasar las dos ese SELECT antes de que
        // cualquiera haga el INSERT. El EXCLUDE constraint de
        // 78_APPOINTMENT_OVERLAP_CONSTRAINT.sql rechaza el segundo INSERT
        // a nivel de base de datos (23P01) -- sin el constraint, esto
        // nunca se dispara y el bug sigue vivo.
        if (insertError.code === '23P01') {
            throw new Error('The selected slot is already booked. Please choose another time.');
        }
        // Dos reintentos con la misma idempotency_key llegaron en paralelo
        // -- el chequeo de arriba no alcanzó a verlo todavía. El índice
        // único (tenant_id, idempotency_key) lo bloquea acá; devolver el
        // turno real en vez de un error.
        if (insertError.code === '23505' && idempotency_key) {
            const { data: existing } = await db
                .from('appointments')
                .select('*, services(name), providers(name)')
                .eq('idempotency_key', idempotency_key)
                .maybeSingle();
            if (existing) return existing;
        }
        throw new Error(`Failed to insert appointment: ${insertError.message}`);
    }
    if (!appointment) {
        throw new Error('Failed to insert appointment: unknown database insert error');
    }

    // 4. CRM Sync: Find or create lead (contact) in public.leads -- hecho
    // DESPUÉS del insert exitoso de arriba (ver comentario del paso 3).
    // No bloqueante: si esto falla, el turno ya creado sigue siendo válido,
    // solo queda sin contacto de CRM vinculado.
    let customerId = null;
    try {
        const cleanPhone = String(customer_phone).trim().replace(/[^\d+]/g, ''); // standardize

        const { data: existingLead } = await db
            .from('leads')
            .select('id')
            .eq('phone', cleanPhone)
            .maybeSingle();

        if (existingLead) {
            customerId = existingLead.id;
            // 18 nov 2026 (A18, tanda 3): no chequeaba `error` -- severidad
            // baja (solo refresca nombre/email de un lead que ya existe),
            // pero sigue siendo una escritura que desaparecía en silencio.
            const { error: refreshErr } = await db.from('leads').update({
                name: customer_name,
                email: customer_email || undefined,
                updated_at: new Date().toISOString()
            }).eq('id', customerId);
            if (refreshErr) {
                console.error('[AppointmentService] No se pudo refrescar nombre/email del lead existente:', {
                    message: refreshErr.message, code: refreshErr.code, details: refreshErr.details, hint: refreshErr.hint, customerId
                });
            }
        } else {
            const remoteJid = `${cleanPhone}@s.whatsapp.net`;
            const { data: newLead, error: leadError } = await db.from('leads').insert({
                instance_id,
                remote_jid: remoteJid,
                name: customer_name,
                email: customer_email || null,
                phone: cleanPhone,
                is_lead: true,
                temperature: 'WARM',
                stage: 'engaged',
                summary: `Contacto creado mediante agendamiento automático de citas.`
            }).select('id').single();

            if (leadError) {
                console.warn('[AppointmentService] Failed to create lead in CRM:', leadError.message);
            } else {
                customerId = newLead.id;
            }
        }

        if (customerId) {
            // 18 nov 2026 (A18, tanda 3 -- el sitio importante de este
            // archivo): el turno YA existe en la base (paso 3, arriba, ya
            // chequeado). Si ESTE update falla en silencio, queda un turno
            // real y confirmado sin cliente vinculado -- nadie se entera
            // hasta que alguien note manualmente que el CRM no tiene el
            // contacto. No se tira (el turno sigue siendo válido, no hay
            // que romper la respuesta al caller por esto), pero se loguea
            // fuerte y se notifica al tenant para que un humano lo revise.
            const { error: linkErr } = await db.from('appointments').update({ customer_id: customerId }).eq('id', appointment.id);
            if (linkErr) {
                console.error('[AppointmentService] No se pudo vincular customer_id al turno (turno queda sin contacto de CRM):', {
                    message: linkErr.message, code: linkErr.code, details: linkErr.details, hint: linkErr.hint,
                    appointmentId: appointment.id, customerId
                });
                createNotification({
                    tenantId,
                    type: 'appointment_crm_link_failed',
                    title: '⚠️ Turno sin contacto de CRM vinculado',
                    message: `El turno de ${customer_name} se creó bien, pero no se pudo vincular al contacto del CRM. Revisalo a mano.`,
                    link: 'appointments'
                });
                // No se actualiza appointment.customer_id -- el objeto
                // devuelto tiene que reflejar lo que de verdad quedó en la
                // base, no lo que se intentó escribir.
            } else {
                appointment.customer_id = customerId;
            }
        }
    } catch (crmErr) {
        console.error('[AppointmentService] CRM contact sync error (non-blocking):', crmErr.message);
    }

    // 5. CRM Note Logging
    if (customerId) {
        try {
            const formattedTime = new Date(start_time).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
            // 18 nov 2026 (A18, tanda 3): .insert() no tira ante un error de
            // Postgrest -- el catch de abajo NUNCA corría sin este `if
            // (error) throw`, así que "CRM note logging failed" nunca se
            // llegó a loguear en la práctica pese a estar escrito.
            const { error: noteInsertErr } = await db.from('lead_notes').insert({
                lead_id: customerId,
                author_id: 'system_bot',
                content: `📅 Cita agendada para el ${formattedTime}. Servicio: ${service.name}. Estado: Pendiente.`
            });
            if (noteInsertErr) throw noteInsertErr;
        } catch (noteErr) {
            console.warn('[AppointmentService] CRM note logging failed:', noteErr.message);
        }
    }

    return appointment;
}

/**
 * Confirms an existing appointment.
 */
async function confirmAppointment(tenantId, appointmentId) {
    if (!tenantId || !appointmentId) {
        throw new Error('tenantId and appointmentId are required for confirmation.');
    }

    const db = getTenantDb(tenantId);
    
    // Fetch appointment to get details
    const { data: apt, error: fetchError } = await db
        .from('appointments')
        .select('customer_id, start_time, service_id, services(name)')
        .eq('id', appointmentId)
        .single();

    if (fetchError || !apt) {
        throw new Error(`Appointment not found: ${fetchError?.message}`);
    }

    const { error: updateError } = await db
        .from('appointments')
        .update({ status: 'confirmed', updated_at: new Date().toISOString() })
        .eq('id', appointmentId);

    if (updateError) {
        throw new Error(`Failed to confirm appointment: ${updateError.message}`);
    }

    // Log confirmation note in CRM
    if (apt.customer_id) {
        try {
            const formattedTime = new Date(apt.start_time).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
            const serviceName = apt.services?.name || 'Servicio';
            // 18 nov 2026 (A18, tanda 3): mismo bug que en createAppointment
            // -- sin el `if (error) throw`, el catch de abajo nunca corría.
            const { error: noteInsertErr } = await db.from('lead_notes').insert({
                lead_id: apt.customer_id,
                author_id: 'system_bot',
                content: `✅ Cita confirmada para el ${formattedTime} (${serviceName}).`
            });
            if (noteInsertErr) throw noteInsertErr;
        } catch (noteErr) {
            console.warn('[AppointmentService] CRM confirmation note logging failed:', noteErr.message);
        }
    }
}

/**
 * Cancels an existing appointment.
 */
async function cancelAppointment(tenantId, appointmentId) {
    if (!tenantId || !appointmentId) {
        throw new Error('tenantId and appointmentId are required for cancellation.');
    }

    const db = getTenantDb(tenantId);

    // Fetch appointment details
    const { data: apt, error: fetchError } = await db
        .from('appointments')
        .select('customer_id, start_time, service_id, services(name)')
        .eq('id', appointmentId)
        .single();

    if (fetchError || !apt) {
        throw new Error(`Appointment not found: ${fetchError?.message}`);
    }

    const { error: updateError } = await db
        .from('appointments')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', appointmentId);

    if (updateError) {
        throw new Error(`Failed to cancel appointment: ${updateError.message}`);
    }

    // Cancel associated unsent reminders
    await db.from('appointment_reminders')
        .delete()
        .eq('appointment_id', appointmentId)
        .is('sent_at', null);

    // Log cancellation note in CRM
    if (apt.customer_id) {
        try {
            const formattedTime = new Date(apt.start_time).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
            const serviceName = apt.services?.name || 'Servicio';
            // 18 nov 2026 (A18, tanda 3): mismo bug -- sin el `if (error)
            // throw`, el catch de abajo nunca corría.
            const { error: noteInsertErr } = await db.from('lead_notes').insert({
                lead_id: apt.customer_id,
                author_id: 'system_bot',
                content: `❌ Cita cancelada para el ${formattedTime} (${serviceName}).`
            });
            if (noteInsertErr) throw noteInsertErr;
        } catch (noteErr) {
            console.warn('[AppointmentService] CRM cancellation note logging failed:', noteErr.message);
        }
    }
}

/**
 * Reprograma (cambia fecha/hora de) un turno existente -- 11 sep 2026,
 * agregado como herramienta real de la IA (bookingTools.js) para no
 * depender de cancelar+recrear. Mismo chequeo de conflicto real que
 * createAppointment(), excluyendo el propio turno que se está moviendo.
 * Vuelve a `status: 'pending'` -- si estaba confirmado, el nuevo horario
 * necesita confirmarse de nuevo.
 */
async function rescheduleAppointment(tenantId, appointmentId, newStartTime) {
    if (!tenantId || !appointmentId || !newStartTime) {
        throw new Error('tenantId, appointmentId y newStartTime son requeridos para reprogramar.');
    }

    const db = getTenantDb(tenantId);

    const { data: apt, error: fetchError } = await db
        .from('appointments')
        .select('customer_id, service_id, provider_id, start_time, services(name)')
        .eq('id', appointmentId)
        .single();
    if (fetchError || !apt) {
        throw new Error(`Appointment not found: ${fetchError?.message}`);
    }

    const { data: service } = await db.from('services').select('duration_minutes, buffer_minutes').eq('id', apt.service_id).maybeSingle();
    const duration = service?.duration_minutes || 30;
    const bufferMs = (service?.buffer_minutes || 0) * 60 * 1000;
    const newStart = new Date(newStartTime);
    if (isNaN(newStart.getTime())) throw new Error('Fecha/hora nueva inválida.');
    const newEnd = new Date(newStart.getTime() + duration * 60 * 1000);

    // 7 nov 2026 (auditoría Wolf/Franqui): mismo chequeo de feriado/
    // vacaciones puntual que createAppointment() ya aplica -- reprogramar
    // no lo tenía, así que un caller "a ciegas" (API externa, Wolf) podía
    // mover un turno justo al día libre del profesional.
    const { data: provider } = await db.from('providers').select('schedule_exceptions').eq('id', apt.provider_id).maybeSingle();
    const exceptions = Array.isArray(provider?.schedule_exceptions) ? provider.schedule_exceptions : [];
    const dateKey = `${newStart.getFullYear()}-${String(newStart.getMonth() + 1).padStart(2, '0')}-${String(newStart.getDate()).padStart(2, '0')}`;
    if (exceptions.some(ex => ex && ex.date === dateKey)) {
        throw new Error('El profesional no trabaja ese día (feriado/vacaciones). Elegí otra fecha.');
    }

    // Mismo chequeo de conflicto real que createAppointment() (incluido el
    // buffer de limpieza del servicio), excluyendo este mismo turno (si
    // no, siempre "chocaría" contra sí mismo).
    const { data: overlapping, error: conflictError } = await db
        .from('appointments')
        .select('id')
        .eq('provider_id', apt.provider_id)
        .neq('id', appointmentId)
        .neq('status', 'cancelled')
        .lt('start_time', newEnd.toISOString())
        .gt('end_time', new Date(newStart.getTime() - bufferMs).toISOString());
    if (conflictError) {
        throw new Error(`Conflict validation failed: ${conflictError.message}`);
    }
    if (overlapping && overlapping.length > 0) {
        throw new Error('El nuevo horario ya está ocupado. Elegí otro horario disponible.');
    }

    const { error: updateError } = await db
        .from('appointments')
        .update({ start_time: newStart.toISOString(), end_time: newEnd.toISOString(), status: 'pending', updated_at: new Date().toISOString() })
        .eq('id', appointmentId);
    if (updateError) {
        // 7 nov 2026 (auditoría Wolf/Franqui): mismo caso que createAppointment()
        // -- dos requests simultáneas pueden pasar el SELECT de arriba antes
        // de que cualquiera actualice; el EXCLUDE constraint de
        // 78_APPOINTMENT_OVERLAP_CONSTRAINT.sql rechaza el segundo UPDATE acá
        // (23P01). Sin este catch, el error crudo de Postgres se filtraba tal
        // cual hacia el endpoint REST nuevo (PUT /appointments/:id/reschedule).
        if (updateError.code === '23P01') {
            throw new Error('El nuevo horario ya está ocupado. Elegí otro horario disponible.');
        }
        throw new Error(`Failed to reschedule appointment: ${updateError.message}`);
    }

    // El recordatorio viejo apuntaba a la hora vieja -- no tiene sentido
    // mandarlo, mismo criterio que cancelAppointment().
    await db.from('appointment_reminders')
        .delete()
        .eq('appointment_id', appointmentId)
        .is('sent_at', null);

    if (apt.customer_id) {
        try {
            const formattedOld = new Date(apt.start_time).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
            const formattedNew = newStart.toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
            const serviceName = apt.services?.name || 'Servicio';
            // 18 nov 2026 (A18, tanda 3): mismo bug -- sin el `if (error)
            // throw`, el catch de abajo nunca corría.
            const { error: noteInsertErr } = await db.from('lead_notes').insert({
                lead_id: apt.customer_id,
                author_id: 'system_bot',
                content: `🔁 Cita reprogramada del ${formattedOld} al ${formattedNew} (${serviceName}).`
            });
            if (noteInsertErr) throw noteInsertErr;
        } catch (noteErr) {
            console.warn('[AppointmentService] CRM reschedule note logging failed:', noteErr.message);
        }
    }

    return { id: appointmentId, start_time: newStart.toISOString(), end_time: newEnd.toISOString() };
}

module.exports = { createAppointment, confirmAppointment, cancelAppointment, rescheduleAppointment };

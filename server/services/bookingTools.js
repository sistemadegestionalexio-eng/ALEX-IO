/**
 * server/services/bookingTools.js
 *
 * Herramientas reales (OpenAI function calling) para que la IA agende
 * turnos siguiendo el system prompt del tenant en lenguaje natural, en
 * vez de la máquina de menús numéricos de conversationalBookingService.js
 * (que sigue existiendo como fallback -- ver alexBrain.js).
 *
 * Cada tool acá reusa los mismos servicios reales que ya usaba el flujo
 * viejo (availabilityService.js, appointmentService.js) -- no se
 * reimplementa la lógica de disponibilidad/creación, solo se le da a la
 * IA una forma de invocarla por nombre en vez de por UUID.
 */

const { getTenantDb } = require('../utils/tenantHelper');
const { getAvailability } = require('./availabilityService');
const { createAppointment, cancelAppointment, rescheduleAppointment } = require('./appointmentService');

function getBookingToolDefinitions() {
    return [
        {
            type: 'function',
            function: {
                name: 'list_services_and_providers',
                description: 'Devuelve la lista real de servicios/especialidades y profesionales/especialistas disponibles en este negocio. Usar SIEMPRE antes de ofrecer especialidades o especialistas, nunca inventar nombres.',
                parameters: { type: 'object', properties: {}, required: [] }
            }
        },
        {
            type: 'function',
            function: {
                name: 'check_availability',
                description: 'Consulta los horarios REALES disponibles para un servicio y profesional en una fecha dada. Usar antes de ofrecer horarios al paciente/cliente -- nunca inventar horarios.',
                parameters: {
                    type: 'object',
                    properties: {
                        service_name: { type: 'string', description: 'Nombre exacto del servicio, tal como lo devolvió list_services_and_providers' },
                        provider_name: { type: 'string', description: 'Nombre exacto del profesional, tal como lo devolvió list_services_and_providers' },
                        date: { type: 'string', description: 'Fecha en formato YYYY-MM-DD' }
                    },
                    required: ['service_name', 'provider_name', 'date']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'create_appointment',
                description: 'Crea el turno/cita REAL en el sistema. Usar solo después de que el cliente confirmó explícitamente fecha, hora, y dio su nombre completo, mail y WhatsApp.',
                parameters: {
                    type: 'object',
                    properties: {
                        service_name: { type: 'string' },
                        provider_name: { type: 'string' },
                        datetime: { type: 'string', description: 'Fecha y hora exacta elegida, formato ISO 8601 (YYYY-MM-DDTHH:mm:ss)' },
                        customer_name: { type: 'string', description: 'Nombre completo del paciente/cliente' },
                        customer_email: { type: 'string', description: 'Mail del paciente/cliente' },
                        customer_phone: { type: 'string', description: 'Número de WhatsApp del paciente/cliente' }
                    },
                    required: ['service_name', 'provider_name', 'datetime', 'customer_name', 'customer_email', 'customer_phone']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'reschedule_my_appointment',
                description: 'Reprograma (cambia la fecha/hora de) el turno existente del cliente que está escribiendo, buscándolo por su teléfono. Usar solo después de consultar check_availability para el nuevo horario y que el cliente confirmó explícitamente el cambio.',
                parameters: {
                    type: 'object',
                    properties: {
                        customer_phone: { type: 'string', description: 'Número de WhatsApp del cliente (el mismo con el que está escribiendo)' },
                        new_datetime: { type: 'string', description: 'Nueva fecha y hora elegida, formato ISO 8601 (YYYY-MM-DDTHH:mm:ss), tal como la devolvió check_availability' }
                    },
                    required: ['customer_phone', 'new_datetime']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'cancel_my_appointment',
                description: 'Cancela un turno existente del cliente que está escribiendo, buscándolo por su teléfono. Usar solo si el cliente confirmó explícitamente que quiere cancelar.',
                parameters: {
                    type: 'object',
                    properties: {
                        customer_phone: { type: 'string', description: 'Número de WhatsApp del cliente (el mismo con el que está escribiendo)' }
                    },
                    required: ['customer_phone']
                }
            }
        }
    ];
}

async function findServiceByName(db, name) {
    const { data } = await db.from('services').select('id, name, duration_minutes').ilike('name', `%${name}%`).limit(1).maybeSingle();
    return data || null;
}

async function findProviderByName(db, name) {
    const { data } = await db.from('providers').select('id, name, working_hours').ilike('name', `%${name}%`).limit(1).maybeSingle();
    return data || null;
}

/**
 * Ejecuta una tool call real. `context` = { tenantId, instanceId, defaultPhone }
 * `defaultPhone` es el número real del canal (remoteJid/senderId) -- se usa
 * como respaldo si el modelo no lo pasó, nunca se inventa un teléfono falso.
 */
async function executeBookingTool(toolName, args, context) {
    const { tenantId, instanceId, defaultPhone } = context;
    const db = getTenantDb(tenantId);

    switch (toolName) {
        case 'list_services_and_providers': {
            const { data: services } = await db.from('services').select('name, duration_minutes');
            const { data: providers } = await db.from('providers').select('name');
            return {
                services: (services || []).map(s => ({ name: s.name, duration_minutes: s.duration_minutes })),
                providers: (providers || []).map(p => p.name)
            };
        }

        case 'check_availability': {
            const service = await findServiceByName(db, args.service_name);
            const provider = await findProviderByName(db, args.provider_name);
            if (!service) return { error: `No existe el servicio "${args.service_name}". Usá list_services_and_providers para ver los reales.` };
            if (!provider) return { error: `No existe el profesional "${args.provider_name}". Usá list_services_and_providers para ver los reales.` };

            // Parsear como fecha LOCAL, no UTC -- `new Date('2026-07-20')`
            // interpreta el string como medianoche UTC, que en cualquier
            // huso horario negativo (ej. Argentina) cae en el día anterior
            // y hace que getAvailability() calcule mal el día de la semana.
            // Mismo patrón ya usado en conversationalBookingService.js →
            // parseDateInput() para el mismo problema.
            const [y, m, d] = String(args.date || '').split('-').map(Number);
            const date = (y && m && d) ? new Date(y, m - 1, d) : new Date(NaN);
            if (isNaN(date.getTime())) return { error: 'Fecha inválida, formato esperado YYYY-MM-DD.' };

            const slots = await getAvailability(tenantId, service.id, provider.id, date);
            return {
                slots: slots.map(s => s.start.toISOString())
            };
        }

        case 'create_appointment': {
            const service = await findServiceByName(db, args.service_name);
            const provider = await findProviderByName(db, args.provider_name);
            if (!service) return { error: `No existe el servicio "${args.service_name}".` };
            if (!provider) return { error: `No existe el profesional "${args.provider_name}".` };

            const start = new Date(args.datetime);
            if (isNaN(start.getTime())) return { error: 'datetime inválido, formato esperado ISO 8601.' };

            try {
                const apt = await createAppointment(tenantId, {
                    service_id: service.id,
                    provider_id: provider.id,
                    start_time: start.toISOString(),
                    customer_name: args.customer_name,
                    customer_email: args.customer_email,
                    customer_phone: args.customer_phone || defaultPhone,
                    instance_id: instanceId,
                    notes: 'Agendado por la IA vía function calling (prompt del tenant).'
                });
                return {
                    success: true,
                    appointment_id: apt.id,
                    service: apt.services?.name,
                    provider: apt.providers?.name,
                    start_time: apt.start_time
                };
            } catch (err) {
                return { error: err.message };
            }
        }

        case 'reschedule_my_appointment': {
            const phone = args.customer_phone || defaultPhone;
            const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
            const { data: appointments } = await db
                .from('appointments')
                .select('id, start_time, services(name), providers(name)')
                .eq('customer_phone', cleanPhone)
                .neq('status', 'cancelled')
                .gte('start_time', new Date().toISOString())
                .order('start_time', { ascending: true })
                .limit(1);

            if (!appointments || appointments.length === 0) {
                return { error: 'No encontré turnos futuros a nombre de ese teléfono.' };
            }

            const newStart = new Date(args.new_datetime);
            if (isNaN(newStart.getTime())) return { error: 'new_datetime inválido, formato esperado ISO 8601.' };

            const apt = appointments[0];
            try {
                const updated = await rescheduleAppointment(tenantId, apt.id, newStart.toISOString());
                return {
                    success: true,
                    appointment_id: updated.id,
                    service: apt.services?.name,
                    provider: apt.providers?.name,
                    previous_start_time: apt.start_time,
                    new_start_time: updated.start_time
                };
            } catch (err) {
                return { error: err.message };
            }
        }

        case 'cancel_my_appointment': {
            const phone = args.customer_phone || defaultPhone;
            const cleanPhone = String(phone || '').replace(/[^\d+]/g, '');
            const { data: appointments } = await db
                .from('appointments')
                .select('id, start_time, services(name), providers(name)')
                .eq('customer_phone', cleanPhone)
                .neq('status', 'cancelled')
                .gte('start_time', new Date().toISOString())
                .order('start_time', { ascending: true })
                .limit(1);

            if (!appointments || appointments.length === 0) {
                return { error: 'No encontré turnos futuros a nombre de ese teléfono.' };
            }

            const apt = appointments[0];
            try {
                await cancelAppointment(tenantId, apt.id);
                return { success: true, cancelled_appointment_id: apt.id };
            } catch (err) {
                return { error: err.message };
            }
        }

        default:
            return { error: `Tool desconocida: ${toolName}` };
    }
}

/**
 * ¿Este tenant tiene agendamiento configurado? (al menos 1 servicio y 1
 * profesional) -- mismo criterio que ya usaba conversationalBookingService.js
 * para decidir si ofrecer agendamiento en absoluto.
 */
async function tenantHasScheduling(tenantId) {
    if (!tenantId) return false;
    const db = getTenantDb(tenantId);
    const { count: svcCount } = await db.from('services').select('id', { count: 'exact', head: true });
    if (!svcCount) return false;
    const { count: provCount } = await db.from('providers').select('id', { count: 'exact', head: true });
    return !!provCount;
}

module.exports = {
    getBookingToolDefinitions,
    executeBookingTool,
    tenantHasScheduling
};

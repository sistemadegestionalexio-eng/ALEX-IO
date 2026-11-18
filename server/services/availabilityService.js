const { getTenantDb } = require('../utils/tenantHelper');

// 11 sep 2026: conversión real de hora-local-del-tenant a UTC, sin
// dependencia externa (Intl ya trae toda la data de husos en Node). Antes,
// `date.setHours(9,0,0,0)` interpretaba "09:00" en el huso horario del
// SERVIDOR (típicamente UTC en Render), no en el del negocio -- un
// proveedor con "09:00-13:00" cargado en su propio huso (ej. Argentina,
// UTC-3) terminaba con turnos calculados 3hs corridos. Mismo tipo de bug ya
// corregido una vez para el DÍA (comentario de bookingTools.js sobre
// parseDateInput), acá se corrige para la HORA también.
//
// Técnica: se arma un instante "candidato" tratando los componentes como si
// fueran UTC, se mide cuánto se corre ese MISMO instante al leerlo en el
// huso real (offset real, incluye horario de verano), y se corrige una
// sola vez -- error posible solo en el instante exacto de un cambio de DST,
// caso borde aceptado (mismo patrón usado internamente por librerías como
// date-fns-tz).
function getTimezoneOffsetMs(date, timeZone) {
    const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
    const parts = dtf.formatToParts(date).reduce((acc, p) => {
        if (p.type !== 'literal') acc[p.type] = p.value;
        return acc;
    }, {});
    const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    return asUTC - date.getTime();
}

function zonedTimeToUtc(year, month, day, hour, minute, timeZone) {
    const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
    const offsetMs = getTimezoneOffsetMs(guess, timeZone);
    return new Date(guess.getTime() - offsetMs);
}

async function getTenantTimezone(db) {
    const { data } = await db.from('business_settings').select('timezone').maybeSingle();
    return data?.timezone || 'America/Mexico_City';
}

// 6 nov 2026: formato de fecha YYYY-MM-DD sin componente de huso --
// coincide 1 a 1 con cómo se guarda cada entrada de schedule_exceptions
// (ver 79_APPOINTMENT_EXCEPTIONS_AND_BUFFER.sql).
function toDateKey(year, month, day) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// ¿El profesional tiene este día completo marcado como feriado/vacaciones?
// Modelo simple: día entero libre, sin franjas horarias parciales (no se
// pidió esa granularidad).
function isScheduleException(provider, dateKey) {
    const exceptions = Array.isArray(provider.schedule_exceptions) ? provider.schedule_exceptions : [];
    return exceptions.some(ex => ex && ex.date === dateKey);
}

/**
 * Calculates available scheduling slots for a service and provider on a given date.
 * Cruxes working hours, excepciones de calendario, buffer de limpieza del
 * servicio, y turnos activos existentes.
 *
 * @param {string} tenantId - Tenant identifier
 * @param {string} serviceId - Service UUID
 * @param {string} providerId - Provider UUID
 * @param {Date} date - Chosen booking date -- se usan solo sus getters
 * LOCALES (getFullYear/getMonth/getDate) para saber qué año/mes/día se
 * pidió; todos los callers reales (bookingTools.js, conversationalBookingService.js,
 * routes/appointments.js) construyen este Date con `new Date(y, m-1, d, ...)`
 * o un string de fecha-hora sin sufijo de huso, así que esos getters
 * siempre devuelven el y/m/d correcto sin importar el huso del servidor.
 * @returns {Promise<Array<{start: Date, end: Date}>>}
 */
async function getAvailability(tenantId, serviceId, providerId, date) {
    if (!tenantId || !serviceId || !providerId || !date) {
        throw new Error('Missing parameters: tenantId, serviceId, providerId, and date are required.');
    }

    const db = getTenantDb(tenantId);

    // 1. Fetch service, provider y huso horario real del negocio
    const { data: service, error: svcError } = await db.from('services').select('*').eq('id', serviceId).single();
    const { data: provider, error: provError } = await db.from('providers').select('*').eq('id', providerId).single();
    const timezone = await getTenantTimezone(db);

    if (svcError || !service) {
        throw new Error(`Service not found: ${svcError?.message || 'invalid id'}`);
    }
    if (provError || !provider) {
        throw new Error(`Provider not found: ${provError?.message || 'invalid id'}`);
    }

    const duration = service.duration_minutes || 30;
    const bufferMs = (service.buffer_minutes || 0) * 60 * 1000;
    const workingHours = provider.working_hours || {};

    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();

    // Feriado/vacaciones puntual del profesional -- corta antes de generar
    // nada, sin importar lo que diga el patrón semanal fijo.
    if (isScheduleException(provider, toDateKey(year, month, day))) {
        return [];
    }

    // Día de la semana según el CALENDARIO pedido (puro y/m/d), sin
    // ninguna conversión de huso de por medio -- el día es el día, sin
    // importar a qué hora exacta amanece en cada huso.
    const dayName = new Date(Date.UTC(year, month - 1, day))
        .toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
        .toLowerCase();
    const todayRanges = workingHours[dayName] || [];

    // 2. Fetch existing active appointments for the day -- ventana del día
    // completo calculada en el huso REAL del negocio, no el del servidor.
    const startOfDay = zonedTimeToUtc(year, month, day, 0, 0, timezone);
    const endOfDay = zonedTimeToUtc(year, month, day, 23, 59, timezone);

    const { data: existingAppointments, error: aptError } = await db
        .from('appointments')
        .select('start_time, end_time')
        .eq('provider_id', providerId)
        .neq('status', 'cancelled')
        // 17 nov 2026 (CT4): filtrar solo por start_time perdía los turnos
        // que cruzan la medianoche (empezaron ayer, terminan hoy). Esta es
        // la semántica real de solapamiento: cualquier turno que empiece
        // antes de que termine el día Y termine después de que empiece.
        .lt('start_time', endOfDay.toISOString())
        .gt('end_time', startOfDay.toISOString());

    if (aptError) {
        throw new Error(`Failed to fetch appointments: ${aptError.message}`);
    }

    // Helper to check if a generated slot overlaps with any active
    // appointment -- el turno existente "ocupa" hasta su fin MÁS el
    // buffer de limpieza del servicio que se está consultando (6 nov
    // 2026: antes no había buffer, dos turnos podían quedar pegados sin
    // margen de limpieza/traslado entre uno y el siguiente).
    const hasOverlap = (slotStart, slotEnd) => {
        return (existingAppointments || []).some(apt => {
            const aptStart = new Date(apt.start_time);
            const aptEnd = new Date(apt.end_time).getTime() + bufferMs;
            // Overlap: slot starts before apt (+ buffer) ends AND slot ends after apt starts
            return slotStart.getTime() < aptEnd && slotEnd > aptStart;
        });
    };

    const slots = [];
    const durationMs = duration * 60 * 1000;

    // 3. Generate slots based on working hours ranges (e.g. "09:00-13:00", "14:00-18:00")
    for (const range of todayRanges) {
        if (!range || typeof range !== 'string' || !range.includes('-')) continue;

        const [startStr, endStr] = range.split('-');
        const [startHour, startMin] = startStr.split(':').map(Number);
        const [endHour, endMin] = endStr.split(':').map(Number);

        // Límites del rango en UTC real, a partir de la hora tal como el
        // profesional la cargó en SU propio huso horario -- antes usaba
        // `date.setHours(...)` (huso del servidor).
        const rangeStartLimit = zonedTimeToUtc(year, month, day, startHour, startMin || 0, timezone);
        const rangeEndLimit = zonedTimeToUtc(year, month, day, endHour, endMin || 0, timezone);

        let currentStart = new Date(rangeStartLimit);

        while (currentStart.getTime() + durationMs <= rangeEndLimit.getTime()) {
            const currentEnd = new Date(currentStart.getTime() + durationMs);

            if (!hasOverlap(currentStart, currentEnd)) {
                slots.push({
                    start: new Date(currentStart),
                    end: new Date(currentEnd)
                });
            }

            // Move to next slot start
            currentStart = new Date(currentEnd);
        }
    }

    return slots;
}

/**
 * Igual que getAvailability(), pero sin profesional fijo -- recorre TODOS
 * los profesionales del tenant y devuelve los horarios libres de cada uno,
 * para servicios marcados `any_available_provider` (6 nov 2026, gap #4 del
 * informe enterprise de citas: "cualquier profesional disponible").
 *
 * @returns {Promise<Array<{start: Date, end: Date, providerId: string, providerName: string}>>}
 * Ordenado por horario de inicio -- el primero de la lista es "el primer
 * horario libre con cualquier profesional", exactamente lo que la mayoría
 * de SaaS de turnos enterprise ofrecen como default.
 */
async function getAvailabilityAnyProvider(tenantId, serviceId, date) {
    if (!tenantId || !serviceId || !date) {
        throw new Error('Missing parameters: tenantId, serviceId, and date are required.');
    }
    const db = getTenantDb(tenantId);
    const { data: providers, error } = await db.from('providers').select('id, name');
    if (error) throw new Error(`Failed to fetch providers: ${error.message}`);
    if (!providers || providers.length === 0) return [];

    const perProvider = await Promise.all(
        providers.map(async p => {
            try {
                const slots = await getAvailability(tenantId, serviceId, p.id, date);
                return slots.map(s => ({ ...s, providerId: p.id, providerName: p.name }));
            } catch {
                return [];
            }
        })
    );

    return perProvider.flat().sort((a, b) => a.start.getTime() - b.start.getTime());
}

module.exports = { getAvailability, getAvailabilityAnyProvider };

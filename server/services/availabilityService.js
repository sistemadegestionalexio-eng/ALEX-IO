const { getTenantDb } = require('../utils/tenantHelper');

/**
 * Calculates available scheduling slots for a service and provider on a given date.
 * Cruxes working hours and existing active appointments.
 * 
 * @param {string} tenantId - Tenant identifier
 * @param {string} serviceId - Service UUID
 * @param {string} providerId - Provider UUID
 * @param {Date} date - Chosen booking date
 * @returns {Promise<Array<{start: Date, end: Date}>>}
 */
async function getAvailability(tenantId, serviceId, providerId, date) {
    if (!tenantId || !serviceId || !providerId || !date) {
        throw new Error('Missing parameters: tenantId, serviceId, providerId, and date are required.');
    }

    const db = getTenantDb(tenantId);

    // 1. Fetch service and provider configs
    const { data: service, error: svcError } = await db.from('services').select('*').eq('id', serviceId).single();
    const { data: provider, error: provError } = await db.from('providers').select('*').eq('id', providerId).single();

    if (svcError || !service) {
        throw new Error(`Service not found: ${svcError?.message || 'invalid id'}`);
    }
    if (provError || !provider) {
        throw new Error(`Provider not found: ${provError?.message || 'invalid id'}`);
    }

    const duration = service.duration_minutes || 30;
    const workingHours = provider.working_hours || {};
    
    // Get weekday in English lower case (monday, tuesday, etc.) to match schema
    const dayName = date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
    const todayRanges = workingHours[dayName] || [];

    // 2. Fetch existing active appointments for the day
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);

    const { data: existingAppointments, error: aptError } = await db
        .from('appointments')
        .select('start_time, end_time')
        .eq('provider_id', providerId)
        .neq('status', 'cancelled')
        .gte('start_time', startOfDay.toISOString())
        .lte('start_time', endOfDay.toISOString());

    if (aptError) {
        throw new Error(`Failed to fetch appointments: ${aptError.message}`);
    }

    // Helper to check if a generated slot overlaps with any active appointment
    const hasOverlap = (slotStart, slotEnd) => {
        return (existingAppointments || []).some(apt => {
            const aptStart = new Date(apt.start_time);
            const aptEnd = new Date(apt.end_time);
            // Overlap: slot starts before apt ends AND slot ends after apt starts
            return slotStart < aptEnd && slotEnd > aptStart;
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

        // Define range boundary dates for today
        const rangeStartLimit = new Date(date);
        rangeStartLimit.setHours(startHour, startMin || 0, 0, 0);

        const rangeEndLimit = new Date(date);
        rangeEndLimit.setHours(endHour, endMin || 0, 0, 0);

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

module.exports = { getAvailability };

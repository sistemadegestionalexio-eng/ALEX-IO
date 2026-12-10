/**
 * tests/a18Dic10FixesBooking.test.js — 10 dic 2026.
 *
 * Tercera tanda de fixes de la auditoría A18 de hoy: la máquina de
 * estados de conversationalBookingService.js no chequeaba el error en
 * casi ningún write de `appointment_booking_states` -- si un paso fallaba
 * en silencio, el bot le contestaba al cliente como si el estado hubiera
 * avanzado, pero en la base seguía en el paso anterior (desincronización,
 * el siguiente mensaje se interpreta contra el estado viejo).
 *
 * Se agregaron 2 helpers (saveBookingState/updateBookingStep, internos,
 * no exportados) que chequean el error y devuelven false -- los casos de
 * abajo verifican el comportamiento solo a través de la API pública
 * (handleBookingMessage), tal como la usa el resto del bot.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}
function chain(resolveValue) {
    const node = {
        select: () => node, eq: () => node, order: () => node, limit: () => node,
        gte: () => node, insert: () => node, update: () => node, delete: () => node,
        maybeSingle: async () => resolveValue, single: async () => resolveValue,
        then: (resolve) => resolve(resolveValue), // soporta `await db.from(...).select(...)` sin terminal
    };
    return node;
}

function setupCommonMocks() {
    mockModule('services/availabilityService.js', { getAvailability: async () => [] });
    mockModule('services/appointmentService.js', { createAppointment: async () => ({ id: 'apt-new' }) });
    mockModule('services/reminderService.js', { scheduleReminders: async () => {} });
}

test('handleBookingMessage (sesión nueva) -- si falla el insert inicial, avisa el error y NO manda el saludo de éxito', async () => {
    setupCommonMocks();
    mockModule('utils/tenantHelper.js', {
        getTenantDb: () => ({
            from: (table) => {
                if (table === 'services') return chain({ data: [{ id: 's1', name: 'Corte', duration_minutes: 30 }], error: null });
                if (table === 'appointment_booking_states') return chain({ data: null, error: { message: 'timeout' } });
                throw new Error(`tabla inesperada: ${table}`);
            },
        }),
    });

    const { handleBookingMessage } = freshRequire('services/conversationalBookingService.js');
    const reply = await handleBookingMessage('t1', 'i1', '5551112222@s.whatsapp.net', 'agendar turno', 'agendar turno', null);

    assert.match(reply, /problema/i, 'no debería mandar el saludo de éxito si el insert inicial falló');
    assert.doesNotMatch(reply, /Con gusto te ayudo/);
});

test('handleBookingMessage (sesión nueva, camino feliz) -- sigue funcionando igual que antes cuando el insert sale bien', async () => {
    setupCommonMocks();
    mockModule('utils/tenantHelper.js', {
        getTenantDb: () => ({
            from: (table) => {
                if (table === 'services') return chain({ data: [{ id: 's1', name: 'Corte', duration_minutes: 30 }], error: null });
                if (table === 'appointment_booking_states') return chain({ data: { id: 'bs1' }, error: null });
                throw new Error(`tabla inesperada: ${table}`);
            },
        }),
    });

    const { handleBookingMessage } = freshRequire('services/conversationalBookingService.js');
    const reply = await handleBookingMessage('t1', 'i1', 'agendar turno', 'agendar turno', 'agendar turno', null);

    assert.match(reply, /Con gusto te ayudo/, 'el camino feliz no debería cambiar');
});

test('handleBookingMessage (paso SELECTING_SERVICE) -- si falla el update de avance de paso, avisa el error y NO dice "Excelente elección"', async () => {
    setupCommonMocks();
    mockModule('utils/tenantHelper.js', {
        getTenantDb: () => ({
            from: (table) => {
                if (table === 'services') return chain({ data: [{ id: 's1', name: 'Corte' }], error: null });
                if (table === 'providers') return chain({ data: [{ id: 'p1', name: 'Dra. López' }], error: null });
                if (table === 'appointment_booking_states') return chain({ data: null, error: { message: 'disco lleno' } });
                throw new Error(`tabla inesperada: ${table}`);
            },
        }),
    });

    const { handleBookingMessage } = freshRequire('services/conversationalBookingService.js');
    const session = { id: 'bs1', current_step: 'SELECTING_SERVICE' };
    const reply = await handleBookingMessage('t1', 'i1', '5551112222@s.whatsapp.net', '1', '1', session);

    assert.match(reply, /problema/i, 'no debería confirmar el avance de paso si el update falló');
    assert.doesNotMatch(reply, /Excelente elección/);
});

test('handleBookingMessage (cancelar, sesión nueva) -- si falla guardar el estado de cancelación, avisa el error en vez de pedir confirmación', async () => {
    setupCommonMocks();
    mockModule('utils/tenantHelper.js', {
        getTenantDb: () => ({
            from: (table) => {
                if (table === 'appointments') return chain({ data: [{ id: 'apt1', appointment_date: '2026-12-20', appointment_time: '10:00', provider_id: 'p1', providers: { name: 'Dra. López' }, services: { name: 'Corte' } }], error: null });
                if (table === 'appointment_booking_states') return chain({ data: null, error: { message: 'timeout' } });
                throw new Error(`tabla inesperada: ${table}`);
            },
        }),
    });

    const { handleBookingMessage } = freshRequire('services/conversationalBookingService.js');
    const reply = await handleBookingMessage('t1', 'i1', '5551112222@s.whatsapp.net', 'cancelar mi turno', 'cancelar mi turno', null);

    assert.match(reply, /problema/i, 'no debería pedir confirmación de cancelación si no se pudo guardar el estado');
    assert.doesNotMatch(reply, /Confirmás que querés cancelarlo/);
});

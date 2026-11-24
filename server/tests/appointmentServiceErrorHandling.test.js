/**
 * tests/appointmentServiceErrorHandling.test.js — A18, tanda 3 (18 nov 2026).
 *
 * appointmentService.js tenia 6 escrituras sin chequear `error`:
 * - 1 sitio importante: vincular customer_id a un turno YA creado -- si
 *   falla en silencio, queda un turno real sin contacto de CRM, y nadie
 *   se entera. Ahora loguea fuerte + notifica al tenant, y NO miente en
 *   el objeto devuelto (customer_id solo se setea si el write funciono).
 * - 5 sitios de severidad baja: 1 refresco de lead existente + 4 inserts
 *   en lead_notes (create/confirm/cancel/reschedule), todos ya wrappeados
 *   en un try/catch cuyo catch NUNCA corria porque insert()/update() no
 *   tiran ante un error de Postgrest -- se agrega `if (error) throw` para
 *   que el catch (ya escrito) efectivamente dispare.
 *
 * Ninguno de los 6 debe cortar el flujo principal (turno creado/
 * confirmado/cancelado/reprogramado sigue respondiendo bien).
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

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

function makeBuilder(resolveFn) {
    const builder = {};
    const chainMethods = ['select', 'eq', 'neq', 'lt', 'gt', 'is', 'order', 'limit', 'single', 'maybeSingle', 'update', 'insert', 'delete', 'upsert'];
    chainMethods.forEach(m => { builder[m] = () => builder; });
    builder.then = (res, rej) => Promise.resolve(resolveFn()).then(res, rej);
    return builder;
}

// Cola de respuestas por tabla, consumida en orden en cada .from(table).
function makeSupabaseMock(queueByTable) {
    return {
        from: (table) => {
            const queue = queueByTable[table];
            let result;
            if (Array.isArray(queue)) {
                result = queue.length ? queue.shift() : { data: null, error: null };
            } else {
                result = queue || { data: null, error: null };
            }
            return makeBuilder(() => result);
        }
    };
}

function captureConsole() {
    const errors = [];
    const warns = [];
    const origError = console.error;
    const origWarn = console.warn;
    console.error = (...args) => errors.push(args);
    console.warn = (...args) => warns.push(args);
    return { errors, warns, restore: () => { console.error = origError; console.warn = origWarn; } };
}

function freshAppointmentService(queueByTable, notifyCalls) {
    mockModule('services/supabaseClient.js', { supabase: makeSupabaseMock(queueByTable), supabaseAdmin: null });
    mockModule('services/notificationService.js', { createNotification: (n) => notifyCalls && notifyCalls.push(n) });
    // utils/tenantHelper.js hace `const { supabase } = require('../services/supabaseClient')`
    // a nivel de modulo -- si queda cacheado de un test anterior, sigue
    // apuntando al mock VIEJO aunque supabaseClient.js se vuelva a mockear.
    const tenantHelperPath = require.resolve(path.join(__dirname, '..', 'utils/tenantHelper.js'));
    delete require.cache[tenantHelperPath];
    return freshRequire('services/appointmentService.js');
}

const BASE_DATA = {
    service_id: 'svc-1', provider_id: 'prov-1',
    start_time: new Date(Date.now() + 3600000).toISOString(),
    customer_name: 'Juan Perez', customer_phone: '+5491111111111', customer_email: 'juan@test.com',
    instance_id: 'inst-1'
};

test('createAppointment -- falla el refresco de nombre/email de un lead EXISTENTE: se loguea con detalle real, el turno igual se crea', async () => {
    const queueByTable = {
        services: [{ data: { id: 'svc-1', name: 'Corte', duration_minutes: 30, buffer_minutes: 0 }, error: null }],
        providers: [{ data: { schedule_exceptions: [] }, error: null }],
        appointments: [
            { data: [], error: null }, // conflict check
            { data: { id: 'apt-1' }, error: null }, // insert
            { data: null, error: null } // update customer_id (no es el foco de este test)
        ],
        leads: [
            { data: { id: 'lead-1' }, error: null }, // existingLead encontrado
            { data: null, error: PG_ERROR } // update de refresco FALLA
        ],
        lead_notes: [{ data: null, error: null }]
    };
    const { createAppointment } = freshAppointmentService(queueByTable);

    const cap = captureConsole();
    let appointment;
    try {
        appointment = await createAppointment('tenant-1', BASE_DATA);
    } finally {
        cap.restore();
    }

    assert.equal(appointment.id, 'apt-1', 'el turno debe crearse igual pese al fallo del refresco del lead');
    const logged = cap.errors.find(a => a[1] && a[1].code === PG_ERROR.code);
    assert.ok(logged, 'el fallo del refresco debía loguearse con detalle real');
});

test('createAppointment -- falla vincular customer_id al turno: se loguea, se notifica, y NO se miente en el objeto devuelto', async () => {
    const queueByTable = {
        services: [{ data: { id: 'svc-1', name: 'Corte', duration_minutes: 30, buffer_minutes: 0 }, error: null }],
        providers: [{ data: { schedule_exceptions: [] }, error: null }],
        appointments: [
            { data: [], error: null }, // conflict check
            { data: { id: 'apt-1' }, error: null }, // insert
            { data: null, error: PG_ERROR } // update customer_id FALLA -- el foco de este test
        ],
        leads: [
            { data: null, error: null }, // sin lead existente
            { data: { id: 'lead-new' }, error: null } // insert de lead nuevo OK
        ],
        lead_notes: [{ data: null, error: null }]
    };
    const notifyCalls = [];
    const { createAppointment } = freshAppointmentService(queueByTable, notifyCalls);

    const cap = captureConsole();
    let appointment;
    try {
        appointment = await createAppointment('tenant-1', BASE_DATA);
    } finally {
        cap.restore();
    }

    assert.equal(appointment.id, 'apt-1', 'el turno igual se crea -- no se corta por esto');
    assert.equal(appointment.customer_id, undefined, 'no debe mentir: si el write de vinculación falló, no debe quedar seteado en el objeto devuelto');

    const logged = cap.errors.find(a => a[1] && a[1].code === PG_ERROR.code);
    assert.ok(logged, 'el fallo de vinculación debía loguearse con detalle real');

    assert.equal(notifyCalls.length, 1, 'debe notificar al tenant -- un turno sin CRM vinculado necesita que un humano lo note');
    assert.equal(notifyCalls[0].tenantId, 'tenant-1');
    assert.equal(notifyCalls[0].type, 'appointment_crm_link_failed');
});

test('createAppointment -- falla el insert en lead_notes: se loguea (console.warn) y el turno igual se devuelve', async () => {
    const queueByTable = {
        services: [{ data: { id: 'svc-1', name: 'Corte', duration_minutes: 30, buffer_minutes: 0 }, error: null }],
        providers: [{ data: { schedule_exceptions: [] }, error: null }],
        appointments: [
            { data: [], error: null },
            { data: { id: 'apt-1' }, error: null },
            { data: null, error: null } // vinculación OK
        ],
        leads: [
            { data: null, error: null },
            { data: { id: 'lead-new' }, error: null }
        ],
        lead_notes: [{ data: null, error: PG_ERROR }] // el foco de este test
    };
    const { createAppointment } = freshAppointmentService(queueByTable);

    const cap = captureConsole();
    let appointment;
    try {
        appointment = await createAppointment('tenant-1', BASE_DATA);
    } finally {
        cap.restore();
    }

    assert.equal(appointment.id, 'apt-1');
    assert.equal(appointment.customer_id, 'lead-new', 'la vinculación sí funcionó en este test -- solo la nota falla');
    const logged = cap.warns.find(a => String(a[0]).includes('note logging failed'));
    assert.ok(logged, 'antes este catch nunca corría -- insert() no tira ante un error de Postgrest sin el `if (error) throw`');
});

test('confirmAppointment -- falla el insert en lead_notes: se loguea y confirmAppointment NO tira', async () => {
    const queueByTable = {
        appointments: [
            { data: { customer_id: 'lead-1', start_time: new Date().toISOString(), service_id: 'svc-1', services: { name: 'Corte' } }, error: null }, // fetch
            { data: null, error: null } // update status confirmed
        ],
        lead_notes: [{ data: null, error: PG_ERROR }]
    };
    const { confirmAppointment } = freshAppointmentService(queueByTable);

    const cap = captureConsole();
    try {
        await confirmAppointment('tenant-1', 'apt-1');
    } finally {
        cap.restore();
    }

    const logged = cap.warns.find(a => String(a[0]).includes('confirmation note logging failed'));
    assert.ok(logged, 'antes este catch nunca corría');
});

test('cancelAppointment -- falla el insert en lead_notes: se loguea y cancelAppointment NO tira', async () => {
    const queueByTable = {
        appointments: [
            { data: { customer_id: 'lead-1', start_time: new Date().toISOString(), service_id: 'svc-1', services: { name: 'Corte' } }, error: null }, // fetch
            { data: null, error: null } // update status cancelled
        ],
        appointment_reminders: [{ data: null, error: null }],
        lead_notes: [{ data: null, error: PG_ERROR }]
    };
    const { cancelAppointment } = freshAppointmentService(queueByTable);

    const cap = captureConsole();
    try {
        await cancelAppointment('tenant-1', 'apt-1');
    } finally {
        cap.restore();
    }

    const logged = cap.warns.find(a => String(a[0]).includes('note logging failed'));
    assert.ok(logged, 'antes este catch nunca corría');
});

test('rescheduleAppointment -- falla el insert en lead_notes: se loguea y rescheduleAppointment NO tira', async () => {
    const queueByTable = {
        appointments: [
            { data: { customer_id: 'lead-1', service_id: 'svc-1', provider_id: 'prov-1', start_time: new Date().toISOString(), services: { name: 'Corte' } }, error: null }, // fetch
            { data: [], error: null }, // conflict check
            { data: null, error: null } // update reschedule
        ],
        services: [{ data: { duration_minutes: 30, buffer_minutes: 0 }, error: null }],
        providers: [{ data: { schedule_exceptions: [] }, error: null }],
        appointment_reminders: [{ data: null, error: null }],
        lead_notes: [{ data: null, error: PG_ERROR }]
    };
    const { rescheduleAppointment } = freshAppointmentService(queueByTable);

    const cap = captureConsole();
    let result;
    try {
        result = await rescheduleAppointment('tenant-1', 'apt-1', new Date(Date.now() + 7200000).toISOString());
    } finally {
        cap.restore();
    }

    assert.equal(result.id, 'apt-1');
    const logged = cap.warns.find(a => String(a[0]).includes('reschedule note logging failed'));
    assert.ok(logged, 'antes este catch nunca corría');
});

/**
 * tests/reminderServiceErrorHandling.test.js — A18, tanda 3 (18 nov 2026).
 *
 * El sitio critico de reminderService.js: marcar sent_at DESPUES de que
 * adapter.sendMessage() ya mando el recordatorio de verdad. Si ese update
 * falla en silencio, el proximo ciclo de polling (60s) vuelve a traer el
 * MISMO recordatorio y lo reenvia al mismo cliente real -- esto NO debe
 * caer en el camino de "fallo de envio" (que reintentaria el ENVIO).
 *
 * Los otros 3 sitios (huerfano, max-retries, incremento de retry_count)
 * corren todos DESPUES de que el envio real ya fallo -- ahi no hay riesgo
 * de reenvio duplicado si tambien fallan, pero antes desaparecian sin
 * loguear nada.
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
    const chainMethods = ['select', 'eq', 'is', 'lte', 'gte', 'order', 'limit', 'single', 'maybeSingle', 'update', 'insert', 'delete', 'upsert'];
    chainMethods.forEach(m => { builder[m] = () => builder; });
    builder.then = (res, rej) => Promise.resolve(resolveFn()).then(res, rej);
    return builder;
}

function makeSupabaseMock(queueByTable, updateCalls) {
    return {
        from: (table) => {
            const queue = queueByTable[table];
            let result;
            if (Array.isArray(queue)) {
                result = queue.length ? queue.shift() : { data: null, error: null };
            } else {
                result = queue || { data: null, error: null };
            }
            return {
                ...makeBuilder(() => result),
                update: (payload) => {
                    if (updateCalls) updateCalls.push({ table, payload });
                    return makeBuilder(() => result);
                }
            };
        }
    };
}

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (...args) => calls.push(args);
    return { calls, restore: () => { console.error = original; } };
}

function freshReminderService({ queueByTable, updateCalls, adapter, notifyCalls }) {
    mockModule('services/supabaseClient.js', { supabase: makeSupabaseMock(queueByTable, updateCalls), supabaseAdmin: null });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/adapterFactory.js', { getAdapterByInstanceId: async () => adapter });
    mockModule('services/notificationService.js', { createNotification: (n) => notifyCalls && notifyCalls.push(n) });
    const tenantHelperPath = require.resolve(path.join(__dirname, '..', 'utils/tenantHelper.js'));
    delete require.cache[tenantHelperPath];
    return freshRequire('services/reminderService.js');
}

const DUE_REMINDER = {
    id: 'rem-1', channel: 'whatsapp', appointment_id: 'apt-1',
    appointments: {
        tenant_id: 'tenant-1', instance_id: 'inst-1', customer_name: 'Juan',
        customer_phone: '+5491111111111', start_time: new Date().toISOString(), services: { name: 'Corte' }
    }
};

const ORPHAN_REMINDER = { id: 'rem-orphan', channel: 'whatsapp', appointment_id: 'apt-x', appointments: null };

test('processDueReminders -- recordatorio huérfano: falla marcarlo como enviado -- se loguea con detalle real', async () => {
    const updateCalls = [];
    const queueByTable = {
        appointment_reminders: [{ data: [ORPHAN_REMINDER], error: null }],
        business_settings: { data: { timezone: 'America/Mexico_City' }, error: null }
    };
    // El mock de update siempre devuelve el mismo `result` consumido por
    // la query -- para este test, forzamos el error en la PRIMERA llamada
    // a .update() sobre appointment_reminders reemplazando el builder.
    const { processDueReminders } = freshReminderService({
        queueByTable: {
            appointment_reminders: [{ data: [ORPHAN_REMINDER], error: null }, { data: null, error: PG_ERROR }],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null }
        },
        updateCalls
    });

    const cap = captureConsoleError();
    try {
        await processDueReminders();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('huérfano'));
    assert.ok(logged, 'el fallo al marcar el huérfano como enviado debía loguearse con detalle real');
});

test('processDueReminders -- el SITIO CRÍTICO: el envío sale bien pero falla marcar sent_at -- se loguea, se notifica, y NO entra al camino de reintento de envío', async () => {
    const updateCalls = [];
    const notifyCalls = [];
    const sentMessages = [];
    const adapter = { sendMessage: async (to, text) => { sentMessages.push({ to, text }); } };

    const { processDueReminders } = freshReminderService({
        queueByTable: {
            appointment_reminders: [
                { data: [DUE_REMINDER], error: null }, // query de recordatorios vencidos
                { data: null, error: PG_ERROR } // update de sent_at FALLA -- el foco de este test
            ],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null }
        },
        updateCalls,
        adapter,
        notifyCalls
    });

    const cap = captureConsoleError();
    try {
        await processDueReminders();
    } finally {
        cap.restore();
    }

    // El mensaje SÍ se mandó -- eso ya pasó y no se puede deshacer.
    assert.equal(sentMessages.length, 1);

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('SE ENVIO'));
    assert.ok(logged, 'el fallo al marcar sent_at después de un envío real debía loguearse con detalle real');

    assert.equal(notifyCalls.length, 1, 'debe notificar al tenant -- riesgo real de reenvío duplicado');
    assert.equal(notifyCalls[0].type, 'reminder_mark_sent_failed');

    // No debe haber intentado el camino de retry_count/max-retries -- ese
    // es para cuando el ENVÍO falla, no cuando el envío funcionó y solo
    // falló el guardado. No debe haber un segundo update con retry_count
    // ni con el shape de "marcar como fallido".
    const retryCountUpdate = updateCalls.find(c => c.payload && Object.prototype.hasOwnProperty.call(c.payload, 'retry_count'));
    assert.equal(retryCountUpdate, undefined, 'no debe haber incrementado retry_count -- el envío no falló, no es ese camino');
});

test('processDueReminders -- el envío falla Y se agotaron los reintentos: falla marcarlo como fallido -- se loguea', async () => {
    const adapter = { sendMessage: async () => { throw new Error('timeout del proveedor'); } };
    const { processDueReminders } = freshReminderService({
        queueByTable: {
            appointment_reminders: [
                { data: [DUE_REMINDER], error: null }, // query
                { data: { retry_count: 4 }, error: null }, // select retry_count -- ya en 4, +1 = 5 = MAX_RETRIES
                { data: null, error: PG_ERROR } // update marcando como fallido FALLA
            ],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null }
        },
        adapter
    });

    const cap = captureConsoleError();
    try {
        await processDueReminders();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('fallido'));
    assert.ok(logged, 'el fallo al marcar como fallido tras agotar reintentos debía loguearse con detalle real');
});

test('processDueReminders -- el envío falla y NO se agotaron los reintentos: falla incrementar retry_count -- se loguea', async () => {
    const adapter = { sendMessage: async () => { throw new Error('timeout del proveedor'); } };
    const { processDueReminders } = freshReminderService({
        queueByTable: {
            appointment_reminders: [
                { data: [DUE_REMINDER], error: null }, // query
                { data: { retry_count: 0 }, error: null }, // select retry_count -- +1 = 1, lejos de MAX_RETRIES
                { data: null, error: PG_ERROR } // update de retry_count FALLA
            ],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null }
        },
        adapter
    });

    const cap = captureConsoleError();
    try {
        await processDueReminders();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('retry_count'));
    assert.ok(logged, 'el fallo al incrementar retry_count debía loguearse con detalle real');
});

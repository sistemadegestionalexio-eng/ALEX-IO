/**
 * tests/courseReminderServiceErrorHandling.test.js — A18, tanda 3 (18 nov 2026).
 *
 * courseReminderService.js es un clon deliberado de reminderService.js
 * (ver cabecera del archivo real) -- mismo patrón crítico: marcar sent_at
 * DESPUÉS de que el aviso de vencimiento ya salió (WhatsApp y/o mail) no
 * chequeaba `error`. Si falla en silencio, el próximo ciclo reenvía el
 * mismo recordatorio a un alumno real.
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

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (...args) => calls.push(args);
    return { calls, restore: () => { console.error = original; } };
}

function freshCourseReminderService({ queueByTable, adapter, notifyCalls }) {
    mockModule('services/supabaseClient.js', { supabase: makeSupabaseMock(queueByTable), supabaseAdmin: null });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/adapterFactory.js', { getAdapterByInstanceId: async () => adapter });
    mockModule('services/whatsapp/whatsappRuntimeState.js', { whatsappSockets: new Map() });
    mockModule('services/whatsapp/instanceOwnership.js', { verifyInstanceOwnership: async () => true });
    mockModule('services/emailChannel.js', {
        sendOwnerAlertEmail: async () => ({ success: true }),
        sendEmailReply: async () => ({ success: false, error: 'no email configurado en este test' })
    });
    mockModule('services/notificationService.js', { createNotification: (n) => notifyCalls && notifyCalls.push(n) });
    return freshRequire('services/courseReminderService.js');
}

// Sin instance_id propio -- usa el fallback (whatsapp_sessions), evita el
// chequeo de ownership por completo.
const ENROLLEE = {
    id: 'enr-1', tenant_id: 'tenant-1', instance_id: null, name: 'Ana',
    phone: '+5491111111111', email: null, course_name: 'Curso X',
    expires_at: '2026-12-31', active: true
};

const DUE_REMINDER = { id: 'rem-1', channel: 'whatsapp', scheduled_at: new Date().toISOString(), notify_admin: false, retry_count: 0, course_enrollees: ENROLLEE };
const INACTIVE_REMINDER = { id: 'rem-inactive', channel: 'whatsapp', scheduled_at: new Date().toISOString(), notify_admin: false, retry_count: 0, course_enrollees: { ...ENROLLEE, active: false } };

test('processDueCourseReminders -- enrollee inactivo/huérfano: falla marcarlo como enviado -- se loguea con detalle real', async () => {
    const { processDueCourseReminders } = freshCourseReminderService({
        queueByTable: {
            course_enrollee_reminders: [{ data: [INACTIVE_REMINDER], error: null }, { data: null, error: PG_ERROR }],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null },
            whatsapp_sessions: { data: null, error: null }
        }
    });

    const cap = captureConsoleError();
    try {
        await processDueCourseReminders();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('inactivo'));
    assert.ok(logged, 'el fallo al marcar el enrollee inactivo/huérfano debía loguearse con detalle real');
});

test('processDueCourseReminders -- el SITIO CRÍTICO: el WhatsApp sale bien pero falla marcar sent_at -- se loguea, se notifica, y no reintenta', async () => {
    const notifyCalls = [];
    const sentMessages = [];
    const adapter = { sendMessage: async (to, text) => { sentMessages.push({ to, text }); } };

    const { processDueCourseReminders } = freshCourseReminderService({
        queueByTable: {
            course_enrollee_reminders: [
                { data: [DUE_REMINDER], error: null }, // query
                { data: null, error: PG_ERROR } // update de sent_at FALLA -- el foco
            ],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null },
            whatsapp_sessions: { data: { instance_id: 'inst-fallback', owner_email: 'owner@test.com' }, error: null }
        },
        adapter,
        notifyCalls
    });

    const cap = captureConsoleError();
    try {
        await processDueCourseReminders();
    } finally {
        cap.restore();
    }

    assert.equal(sentMessages.length, 1, 'el WhatsApp sí se mandó -- eso ya pasó');

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('SE ENVIO'));
    assert.ok(logged, 'el fallo al marcar sent_at después de un envío real debía loguearse con detalle real');

    assert.equal(notifyCalls.length, 1, 'debe notificar al tenant -- riesgo real de reenvío duplicado');
    assert.equal(notifyCalls[0].type, 'course_reminder_mark_sent_failed');

    // No debe quedar ningún otro update pendiente en la cola -- si el
    // código hubiera caído por error en el camino de retry_count, habría
    // intentado consumir una entrada más de la cola (que no existe acá).
    assert.equal(cap.calls.some(a => String(a[0]).includes('retry_count')), false, 'no debe haber tocado el camino de retry_count -- el envío no falló');
});

test('processDueCourseReminders -- fallan los 2 canales Y se agotaron los reintentos: falla marcarlo como fallido -- se loguea', async () => {
    const adapter = { sendMessage: async () => { throw new Error('timeout del proveedor'); } };
    const { processDueCourseReminders } = freshCourseReminderService({
        queueByTable: {
            course_enrollee_reminders: [
                { data: [{ ...DUE_REMINDER, retry_count: 4 }], error: null }, // query -- retry_count 4, +1 = 5 = MAX_RETRIES
                { data: null, error: PG_ERROR } // update marcando como fallido FALLA
            ],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null },
            whatsapp_sessions: { data: { instance_id: 'inst-fallback', owner_email: 'owner@test.com' }, error: null }
        },
        adapter
    });

    const cap = captureConsoleError();
    try {
        await processDueCourseReminders();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('fallido'));
    assert.ok(logged, 'el fallo al marcar como fallido tras agotar reintentos debía loguearse con detalle real');
});

test('processDueCourseReminders -- fallan los 2 canales y NO se agotaron los reintentos: falla incrementar retry_count -- se loguea', async () => {
    const adapter = { sendMessage: async () => { throw new Error('timeout del proveedor'); } };
    const { processDueCourseReminders } = freshCourseReminderService({
        queueByTable: {
            course_enrollee_reminders: [
                { data: [{ ...DUE_REMINDER, retry_count: 0 }], error: null },
                { data: null, error: PG_ERROR } // update de retry_count FALLA
            ],
            business_settings: { data: { timezone: 'America/Mexico_City' }, error: null },
            whatsapp_sessions: { data: { instance_id: 'inst-fallback', owner_email: 'owner@test.com' }, error: null }
        },
        adapter
    });

    const cap = captureConsoleError();
    try {
        await processDueCourseReminders();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code && String(a[0]).includes('retry_count'));
    assert.ok(logged, 'el fallo al incrementar retry_count debía loguearse con detalle real');
});

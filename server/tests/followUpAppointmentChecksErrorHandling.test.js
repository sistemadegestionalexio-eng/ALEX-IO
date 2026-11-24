/**
 * tests/followUpAppointmentChecksErrorHandling.test.js — A18, tanda 3
 * (18 nov 2026).
 *
 * checkAppointmentFollowUp() y checkPeriodicControls() marcan
 * followup_sent_at DESPUÉS de que sendFollowUp() ya mandó el mensaje de
 * verdad (result.sent === true). Si ese update falla en silencio, la
 * próxima corrida del chequeo periódico vuelve a encontrar el mismo
 * turno y reenvía el seguimiento al mismo cliente real.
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
    ['select', 'eq', 'in', 'is', 'lt', 'or', 'not', 'limit', 'update'].forEach(m => { builder[m] = () => builder; });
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

function freshModule({ queueByTable, notifyCalls }) {
    mockModule('services/supabaseClient.js', { supabase: makeSupabaseMock(queueByTable), supabaseAdmin: null });
    mockModule('services/notificationService.js', { createNotification: (n) => notifyCalls && notifyCalls.push(n) });
    mockModule('services/followUp/followUpHelpers.js', {
        rulesFor: (rulesByTenant, tenantId) => (rulesByTenant && rulesByTenant[tenantId]) || { APPOINTMENT_UNCONFIRMED_HOURS_BEFORE: 24 },
        loosestBound: () => 24,
        getCompanyName: async () => ({ companyName: 'Test Co' }),
        getTemplateConfig: async () => ({ appointmentTemplate: null, language: 'es', customPrompt: null }),
        draftFollowUpMessage: async () => 'Mensaje de seguimiento de prueba',
        sendFollowUp: async () => ({ sent: true }),
        logCampaignJob: async () => {}
    });
    return freshRequire('services/followUp/followUpAppointmentChecks.js');
}

test('checkAppointmentFollowUp -- el seguimiento sale bien pero falla marcar followup_sent_at: se loguea, se notifica', async () => {
    const notifyCalls = [];
    const apt = {
        id: 'apt-1', tenant_id: 'tenant-1', instance_id: 'inst-1', customer_name: 'Juan',
        customer_phone: '+5491111111111', start_time: new Date().toISOString(), status: 'no-show',
        followup_sent_at: null, services: { name: 'Corte' }, leads: null
    };
    const { checkAppointmentFollowUp } = freshModule({
        queueByTable: {
            appointments: [
                { data: [apt], error: null }, // query
                { data: null, error: PG_ERROR } // update followup_sent_at FALLA -- el foco
            ]
        },
        notifyCalls
    });

    const cap = captureConsoleError();
    try {
        await checkAppointmentFollowUp(['tenant-1'], new Map(), new Map(), {});
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code);
    assert.ok(logged, 'el fallo al marcar followup_sent_at después de un envío real debía loguearse con detalle real');
    assert.equal(notifyCalls.length, 1, 'debe notificar -- riesgo real de reenvío duplicado');
    assert.equal(notifyCalls[0].type, 'appointment_followup_mark_sent_failed');
});

test('checkPeriodicControls -- el seguimiento sale bien pero falla marcar followup_sent_at: se loguea, se notifica', async () => {
    const notifyCalls = [];
    const apt = {
        id: 'apt-2', tenant_id: 'tenant-1', instance_id: 'inst-1', customer_id: 'lead-1', customer_name: 'Ana',
        customer_phone: '+5491111111111', service_id: 'svc-1',
        start_time: new Date(Date.now() - 400 * 86400000).toISOString(), // hace 400 días
        status: 'confirmed', followup_sent_at: null,
        services: { name: 'Control anual', recurrence_days: 365 }, leads: null
    };
    const { checkPeriodicControls } = freshModule({
        queueByTable: {
            appointments: [
                { data: [apt], error: null }, // query
                { data: null, error: PG_ERROR } // update followup_sent_at FALLA -- el foco
            ]
        },
        notifyCalls
    });

    const cap = captureConsoleError();
    try {
        await checkPeriodicControls(['tenant-1'], new Map(), new Map());
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(a => a[1] && a[1].code === PG_ERROR.code);
    assert.ok(logged, 'el fallo al marcar followup_sent_at después de un envío real debía loguearse con detalle real');
    assert.equal(notifyCalls.length, 1, 'debe notificar -- riesgo real de reenvío duplicado');
});

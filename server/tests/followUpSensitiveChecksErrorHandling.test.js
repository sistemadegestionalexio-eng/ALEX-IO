/**
 * tests/followUpSensitiveChecksErrorHandling.test.js — A18, tanda 2 (18
 * nov 2026).
 *
 * followUpSensitiveChecks.js tiene 6 escrituras "marcar como procesado"
 * sin chequear `error`, todas dentro de for-loops -- nunca se tira (no
 * cortar el resto del lote). Cinco son internas (alertas/resúmenes al
 * dueño, no al cliente) -- si fallan, en el peor caso se repite un email
 * interno, se loguea sin notificar. La sexta (checkPostConsultCheckIn,
 * tras enqueueApproval) es la delicada: si falla, el próximo poll vuelve
 * a encolar una SEGUNDA aprobación duplicada para el mismo turno -- se
 * loguea Y se notifica.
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

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (...args) => calls.push(args);
    return { calls, restore: () => { console.error = original; } };
}

function chain(resolver) {
    const obj = {
        then: (res, rej) => Promise.resolve(resolver()).then(res, rej),
        maybeSingle: () => Promise.resolve(resolver()),
        single: () => Promise.resolve(resolver())
    };
    return new Proxy(obj, {
        get(target, prop) {
            if (prop in target) return target[prop];
            if (typeof prop === 'symbol') return undefined;
            return () => chain(resolver);
        }
    });
}

function setup(opts = {}) {
    const notifications = [];
    const updateCalls = [];
    const queues = {};
    for (const [table, fns] of Object.entries(opts.selectQueues || {})) queues[table] = [...fns];

    const client = {
        from(table) {
            return {
                select: () => chain(() => {
                    const q = queues[table];
                    const fn = q && q.length ? q.shift() : null;
                    return fn ? fn() : { data: null, error: null };
                }),
                update: (patch) => chain(() => {
                    updateCalls.push({ table, patch });
                    const shouldFail = opts.failUpdate ? opts.failUpdate(table, patch) : false;
                    return { data: shouldFail ? null : {}, error: shouldFail ? PG_ERROR : null };
                })
            };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client });
    mockModule('services/optOutService.js', { isOptedOut: async () => !!opts.optedOut });
    mockModule('services/ownerNotifyService.js', { notifyOwner: async () => {} });
    mockModule('services/notificationService.js', { createNotification: (n) => notifications.push(n) });
    mockModule('services/followUp/followUpHelpers.js', {
        rulesFor: () => ({
            STALE_HUMAN_ESCALATION_HOURS: 0,
            DAILY_SUMMARY_MIN_GAP_HOURS: 0,
            CHURN_ALERT_COOLDOWN_DAYS: 0,
            POST_CONSULT_CHECKIN_DELAY_HOURS: 0,
            APPROVAL_QUEUE_EXPIRY_HOURS: 48
        }),
        loosestBound: () => 0,
        getCompanyName: async () => ({ companyName: 'Test Co', ownerEmail: 'owner@test.com' }),
        getTemplateConfig: async () => ({ customPrompt: null }),
        draftFollowUpMessage: async () => (opts.draftMessage !== undefined ? opts.draftMessage : 'mensaje de prueba'),
        classifyChurnRisk: async () => opts.churnClassification || { at_risk: false, reason: null }
    });
    mockModule('services/followUp/followUpApproval.js', { enqueueApproval: async () => ({ queued: true }) });

    const svc = freshRequire('services/followUp/followUpSensitiveChecks.js');
    return { svc, updateCalls, notifications };
}

const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

test('checkStaleEscalation -- si falla el update de escalated_at, se loguea (NO se notifica -- solo riesgo de email repetido)', async () => {
    const conv = { id: 'conv-1', tenant_id: 't1', instance_id: 'i1', remote_jid: '549110@s.whatsapp.net', paused_at: hoursAgo(10), escalated_at: null };
    const { svc, notifications } = setup({
        selectQueues: { conversation_states: [() => ({ data: [conv], error: null })] },
        failUpdate: (table) => table === 'conversation_states'
    });

    const cap = captureConsoleError();
    await svc.checkStaleEscalation(['t1'], new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    assert.equal(notifications.length, 0, 'es una alerta interna -- no corresponde notificar como riesgo de reenvío al cliente');
});

test('checkDailySummary -- si falla el update de last_followup_summary_at, se loguea', async () => {
    const settings = { tenant_id: 't1', last_followup_summary_at: null };
    const { svc } = setup({
        selectQueues: {
            business_settings: [() => ({ data: [settings], error: null })],
            whatsapp_sessions: [() => ({ data: [{ instance_id: 'i1', company_name: 'Test Co', owner_email: 'owner@test.com' }], error: null })],
            leads: [
                () => ({ count: 2, error: null }), // coldCount
                () => ({ count: 0, error: null }), // hotCount
                () => ({ count: 2, error: null })  // totalLeadsCount
            ],
            appointments: [
                () => ({ count: 0, error: null }), // apptCount
                () => ({ count: 0, error: null })  // totalApptCount
            ],
            prompt_refinement_queue: [() => ({ data: [], error: null })],
            campaign_jobs: [() => ({ count: 0, error: null })]
        },
        failUpdate: (table) => table === 'business_settings'
    });

    const cap = captureConsoleError();
    await svc.checkDailySummary(['t1'], new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
});

test("checkChurnIntent -- 'sin riesgo': si falla el update, se loguea", async () => {
    const lead = { id: 'lead-1', tenant_id: 't1', instance_id: 'i1', remote_jid: '549110@s.whatsapp.net', name: 'Juan', last_message_at: hoursAgo(1), churn_alerted_at: null };
    const { svc, notifications } = setup({
        selectQueues: {
            leads: [() => ({ data: [lead], error: null })],
            messages: [() => ({ data: [{ content: 'hola' }], error: null })]
        },
        churnClassification: { at_risk: false, reason: null },
        failUpdate: (table) => table === 'leads'
    });

    const cap = captureConsoleError();
    await svc.checkChurnIntent(['t1'], new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    assert.equal(notifications.length, 0);
});

test("checkChurnIntent -- 'en riesgo' (email ya mandado): si falla el update, se loguea", async () => {
    const lead = { id: 'lead-2', tenant_id: 't1', instance_id: 'i1', remote_jid: '549111@s.whatsapp.net', name: 'Ana', last_message_at: hoursAgo(1), churn_alerted_at: null };
    const { svc, notifications } = setup({
        selectQueues: {
            leads: [() => ({ data: [lead], error: null })],
            messages: [() => ({ data: [{ content: 'quiero cancelar' }], error: null })]
        },
        churnClassification: { at_risk: true, reason: 'mencionó cancelar' },
        failUpdate: (table) => table === 'leads'
    });

    const cap = captureConsoleError();
    await svc.checkChurnIntent(['t1'], new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real (puede repetirse la alerta de baja al dueño)');
    assert.equal(notifications.length, 0, 'es una alerta interna -- no corresponde notificar como riesgo al cliente');
});

test('checkPostConsultCheckIn -- opt-out (sin encolar nada): si falla el update, se loguea sin notificar', async () => {
    const apt = { id: 'apt-1', tenant_id: 't1', instance_id: 'i1', customer_id: 'cust-1', customer_name: 'Pedro', customer_phone: '5491100000000', start_time: hoursAgo(10), status: 'confirmed', checkin_queued_at: null, services: { name: 'Consulta' }, leads: { last_message_at: hoursAgo(5) } };
    const { svc, notifications } = setup({
        selectQueues: { appointments: [() => ({ data: [apt], error: null })] },
        optedOut: true,
        failUpdate: (table) => table === 'appointments'
    });

    const cap = captureConsoleError();
    await svc.checkPostConsultCheckIn(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    assert.equal(notifications.length, 0, 'opt-out -- no se encoló nada, sin riesgo de duplicado');
});

test('checkPostConsultCheckIn -- aprobación YA encolada, falla el update de checkin_queued_at -- se loguea Y se notifica (riesgo de aprobación duplicada)', async () => {
    const apt = { id: 'apt-2', tenant_id: 't1', instance_id: 'i1', customer_id: 'cust-2', customer_name: 'Lucía', customer_phone: '5491100000001', start_time: hoursAgo(10), status: 'confirmed', checkin_queued_at: null, services: { name: 'Consulta' }, leads: { last_message_at: hoursAgo(5) } };
    const { svc, notifications } = setup({
        selectQueues: { appointments: [() => ({ data: [apt], error: null })] },
        optedOut: false,
        draftMessage: 'Hola Lucía, ¿cómo te fue?',
        failUpdate: (table) => table === 'appointments'
    });

    const cap = captureConsoleError();
    await svc.checkPostConsultCheckIn(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    const notif = notifications.find(n => n.type === 'followup_mark_sent_failed');
    assert.ok(notif, 'debe notificar -- riesgo real de una segunda aprobación duplicada en el próximo ciclo');
});

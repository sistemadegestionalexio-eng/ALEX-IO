/**
 * tests/followUpSalesChecksErrorHandling.test.js — A18, tanda 2 (18 nov
 * 2026).
 *
 * followUpSalesChecks.js tiene 6 escrituras de "marcar como contactado"
 * (leads/appointments/customer_subscriptions) sin chequear `error`,
 * TODAS dentro de un for-loop sobre hasta 500 filas por corrida. Un
 * throw ahí tumbaría el resto del lote por una sola fila con error --
 * se loguea y se sigue, nunca se tira. Cuando la escritura sigue a un
 * mensaje YA enviado de verdad, además se notifica: si no queda
 * registrado, el próximo poll vuelve a pasar el cooldown y reenvía el
 * mismo mensaje al mismo lead/cliente.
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

// Chain genérica: cualquier método encadenado (.eq/.not/.lt/.or/.limit/
// .gt/...) devuelve el mismo objeto; `.then`/`.maybeSingle`/`.single`
// resuelven via el resolver dado -- cubre tanto "await query" directo
// como "await query.maybeSingle()", sin tener que replicar cada chain
// real a mano.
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

/**
 * @param {Object} opts
 * @param {Object<string, Array<Function>>} [opts.selectQueues] - por tabla, cola de funciones que devuelven {data,error} en orden de llamada
 * @param {(table:string, patch:Object) => boolean} [opts.failUpdate]
 */
function setup(opts = {}) {
    const updateCalls = [];
    const notifications = [];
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
                update: (patch) => {
                    const shouldFail = opts.failUpdate ? opts.failUpdate(table, patch) : false;
                    return chain(() => {
                        updateCalls.push({ table, patch });
                        return { data: shouldFail ? null : {}, error: shouldFail ? PG_ERROR : null };
                    });
                }
            };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client });
    mockModule('services/followUp/followUpHelpers.js', {
        rulesFor: () => ({
            MAX_FOLLOWUP_COUNT: 10, FOLLOWUP_COOLDOWN_DAYS: 0,
            COLD_LEAD_DAYS: 0, HOT_STALLED_DAYS: 0, WARM_NURTURE_DAYS: 0, REACTIVATION_INACTIVE_DAYS: 0,
            BIRTHDAY_COOLDOWN_DAYS: 0,
            CROSS_SELL_DELAY_HOURS: 0,
            REVIEW_REQUEST_DELAY_HOURS: 0,
            RENEWAL_REMINDER_DAYS_BEFORE: 9999, RENEWAL_REMINDER_COOLDOWN_DAYS: 0
        }),
        loosestBound: () => 0,
        getCompanyName: async () => ({ companyName: 'Test Co' }),
        getTemplateConfig: async () => ({ reengagementTemplate: 'tpl_x', language: 'es', customPrompt: null }),
        draftFollowUpMessage: async () => 'mensaje de prueba',
        sendFollowUp: opts.sendFollowUp || (async () => ({ sent: true })),
        logCampaignJob: async () => {}
    });
    mockModule('services/notificationService.js', { createNotification: (n) => notifications.push(n) });

    const svc = freshRequire('services/followUp/followUpSalesChecks.js');
    return { svc, updateCalls, notifications };
}

const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

test('checkLeadEngagement -- si falla el update de last_followup_at tras un envío real, se loguea + notifica, NO se tira', async () => {
    const lead = { id: 'lead-1', tenant_id: 't1', instance_id: 'i1', remote_jid: null, phone: '5491100000000', name: 'Juan', temperature: 'cold', stage: 'new', last_message_at: hoursAgo(100), last_followup_at: null, followup_count: 0 };
    const { updateCalls, notifications } = await (async () => {
        const r = setup({
            selectQueues: { leads: [() => ({ data: [lead], error: null })] },
            failUpdate: (table) => table === 'leads'
        });
        const cap = captureConsoleError();
        let threw = null;
        try {
            await r.svc.checkLeadEngagement(['t1'], new Map(), new Map(), {});
        } catch (e) { threw = e; }
        assert.equal(threw, null, 'no debe tirar -- tumbaría el resto del lote');
        const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
        assert.ok(logged, 'debía loguearse con detalle real');
        cap.restore();
        return r;
    })();

    assert.ok(updateCalls.some(c => c.table === 'leads'), 'debe haber intentado marcar el followup');
    const notif = notifications.find(n => n.type === 'followup_mark_sent_failed');
    assert.ok(notif, 'debe notificar -- riesgo de reenvío en el próximo poll');
});

test('checkSpecialDates -- si falla el update de cumpleaños tras un envío real, se loguea + notifica', async () => {
    const today = new Date();
    const lead = { id: 'lead-2', tenant_id: 't1', instance_id: 'i1', remote_jid: null, phone: '5491100000001', name: 'Ana', birthday: new Date(2000, today.getUTCMonth(), today.getUTCDate()).toISOString(), last_message_at: hoursAgo(10), last_followup_at: null };
    const { svc, updateCalls, notifications } = setup({
        selectQueues: { leads: [() => ({ data: [lead], error: null })] },
        failUpdate: (table) => table === 'leads'
    });

    const cap = captureConsoleError();
    await svc.checkSpecialDates(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    const notif = notifications.find(n => n.type === 'followup_mark_sent_failed');
    assert.ok(notif, 'debe notificar -- riesgo de reenvío en el próximo poll');
});

test("checkCrossSell -- turno futuro ya existe (sin envío): si falla el update, solo se loguea, NO se notifica", async () => {
    const apt = { id: 'apt-1', tenant_id: 't1', instance_id: 'i1', customer_id: 'cust-1', customer_name: 'Pedro', customer_phone: '5491100000002', service_id: 'svc-1', start_time: hoursAgo(10), status: 'confirmed', cross_sell_sent_at: null, services: { name: 'Corte', suggested_service_id: 'svc-2' }, leads: { last_message_at: hoursAgo(5) } };
    const { svc, updateCalls, notifications } = setup({
        selectQueues: {
            appointments: [
                () => ({ data: [apt], error: null }), // query principal
                () => ({ data: { id: 'future-apt-1' }, error: null }) // futureAppt SÍ existe
            ]
        },
        failUpdate: (table) => table === 'appointments'
    });

    const cap = captureConsoleError();
    await svc.checkCrossSell(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    assert.equal(notifications.length, 0, 'no se mandó ningún mensaje -- no corresponde notificar como "enviado sin registrar"');
});

test('checkCrossSell -- mensaje enviado, falla el update de cross_sell_sent_at -- se loguea + notifica', async () => {
    const apt = { id: 'apt-2', tenant_id: 't1', instance_id: 'i1', customer_id: 'cust-2', customer_name: 'Lucía', customer_phone: '5491100000003', service_id: 'svc-1', start_time: hoursAgo(10), status: 'confirmed', cross_sell_sent_at: null, services: { name: 'Corte', suggested_service_id: 'svc-2' }, leads: { last_message_at: hoursAgo(5) } };
    // futureAppt NO existe -- el select de 'appointments' se llama dos
    // veces (la query principal y la sub-consulta de futureAppt).
    const r2 = setup({
        selectQueues: {
            appointments: [
                () => ({ data: [apt], error: null }),
                () => ({ data: null, error: null }) // futureAppt NO existe
            ],
            services: [() => ({ data: { name: 'Color' }, error: null })]
        },
        failUpdate: (table) => table === 'appointments'
    });

    const cap = captureConsoleError();
    await r2.svc.checkCrossSell(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    const notif = r2.notifications.find(n => n.type === 'followup_mark_sent_failed');
    assert.ok(notif, 'debe notificar -- riesgo de reenvío en el próximo poll');
});

test('checkReviewRequest -- mensaje enviado, falla el update de review_requested_at -- se loguea + notifica', async () => {
    const apt = { id: 'apt-3', tenant_id: 't1', instance_id: 'i1', customer_id: 'cust-3', customer_name: 'Marta', customer_phone: '5491100000004', start_time: hoursAgo(10), status: 'confirmed', review_requested_at: null, services: { name: 'Manicura' }, leads: { last_message_at: hoursAgo(5) } };
    const { svc, updateCalls, notifications } = setup({
        selectQueues: { appointments: [() => ({ data: [apt], error: null })] },
        failUpdate: (table) => table === 'appointments'
    });

    const cap = captureConsoleError();
    await svc.checkReviewRequest(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    const notif = notifications.find(n => n.type === 'followup_mark_sent_failed');
    assert.ok(notif, 'debe notificar -- riesgo de reenvío en el próximo poll');
});

test('checkRenewalAlert -- mensaje enviado, falla el update de last_renewal_reminder_at -- se loguea + notifica', async () => {
    const sub = { id: 'sub-1', tenant_id: 't1', lead_id: 'lead-5', service_id: 'svc-3', renews_at: new Date(Date.now() + 86400000).toISOString(), status: 'active', last_renewal_reminder_at: null, leads: { instance_id: 'i1', name: 'Roberto', phone: '5491100000005', remote_jid: null, last_message_at: hoursAgo(5) }, services: { name: 'Plan mensual' } };
    const { svc, updateCalls, notifications } = setup({
        selectQueues: { customer_subscriptions: [() => ({ data: [sub], error: null })] },
        failUpdate: (table) => table === 'customer_subscriptions'
    });

    const cap = captureConsoleError();
    await svc.checkRenewalAlert(['t1'], new Map(), new Map(), {});
    cap.restore();

    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
    const notif = notifications.find(n => n.type === 'followup_mark_sent_failed');
    assert.ok(notif, 'debe notificar -- riesgo de reenvío en el próximo poll');
});

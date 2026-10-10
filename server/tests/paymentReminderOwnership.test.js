/**
 * tests/paymentReminderOwnership.test.js — auditoría 43277ea, bug #2
 * (defensa en profundidad).
 *
 * processDuePaymentReminders() (paymentReminderService.js) manda el
 * recordatorio usando `acct.instance_id` vía getAdapterByInstanceId(), que
 * no valida tenant por sí solo. El fix real está en dialerRoutes.js (ya no
 * se puede insertar una cuenta con un instanceId ajeno) -- este test cubre
 * la segunda capa: si una fila vieja/corrupta tuviera igual un instance_id
 * que no pertenece a su propio tenant_id, el envío debe bloquearse, nunca
 * mandar desde el bot de otro negocio.
 *
 * Corre offline: todos los módulos externos se mockean vía require.cache
 * ANTES de requerir el módulo bajo prueba, mismo patrón que el resto de la
 * suite (ver tests/line.webhook.test.js).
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

const state = {
    reminders: [],
    updates: [],
    adapterCalls: [],
    sentMessages: [],
    ownershipResult: true
};

function resetState() {
    state.reminders = [];
    state.updates = [];
    state.adapterCalls = [];
    state.sentMessages = [];
    state.ownershipResult = true;
}

function makeBuilder(table) {
    const ctx = { filters: [], op: 'select' };
    const b = {
        select() { return b; },
        is() { return b; },
        lte() { return b; },
        limit() { return Promise.resolve({ data: table === 'payment_reminders' ? state.reminders : [], error: null }); },
        update(row) {
            ctx.op = 'update';
            return {
                eq(k, v) {
                    state.updates.push({ table, row, id: v });
                    return Promise.resolve({ data: null, error: null });
                }
            };
        },
        eq() { return b; },
        maybeSingle() { return Promise.resolve({ data: null, error: null }); }
    };
    return b;
}

mockModule('services/supabaseClient.js', {
    supabase: { from: makeBuilder },
    supabaseAdmin: { from: makeBuilder },
    isSupabaseEnabled: true
});
mockModule('services/redisService.js', { redis: null });
mockModule('services/whatsapp/whatsappRuntimeState.js', { whatsappSockets: {} });
mockModule('services/adapterFactory.js', {
    getAdapterByInstanceId: async (instanceId) => {
        state.adapterCalls.push(instanceId);
        return {
            sendMessage: async (phone, text) => { state.sentMessages.push({ phone, text }); }
        };
    }
});
mockModule('services/whatsapp/instanceOwnership.js', {
    verifyInstanceOwnership: async () => state.ownershipResult
});

const { processDuePaymentReminders } = freshRequire('services/paymentReminderService.js');

test.beforeEach(resetState);

test('processDuePaymentReminders bloquea el envío si instance_id no pertenece al tenant de la cuenta', async () => {
    state.ownershipResult = false; // el instance_id de la cuenta NO es de este tenant
    state.reminders = [{
        id: 'rem_1',
        channel: 'whatsapp',
        scheduled_at: new Date().toISOString(),
        retry_count: 0,
        collections_accounts: {
            id: 'acct_1',
            tenant_id: 'tenant_victim',
            instance_id: 'instance_ajeno',
            debtor_name: 'Juan',
            phone: '+5491112345678',
            amount_due: 100,
            currency: 'USD',
            due_date: '2026-12-01'
        }
    }];

    await processDuePaymentReminders();

    assert.equal(state.adapterCalls.length, 0, 'no debe obtener el adaptador si la pertenencia no es válida');
    assert.equal(state.sentMessages.length, 0, 'no debe mandar ningún mensaje');
    assert.equal(state.updates.length, 1, 'debe registrar el fallo (reintento o marcado como fallido)');
    assert.equal(state.updates[0].id, 'rem_1');
});

test('processDuePaymentReminders manda normal cuando instance_id sí pertenece al tenant de la cuenta', async () => {
    state.ownershipResult = true;
    state.reminders = [{
        id: 'rem_2',
        channel: 'whatsapp',
        scheduled_at: new Date().toISOString(),
        retry_count: 0,
        collections_accounts: {
            id: 'acct_2',
            tenant_id: 'tenant_real',
            instance_id: 'instance_del_tenant_real',
            debtor_name: 'Ana',
            phone: '+5491199998888',
            amount_due: 50,
            currency: 'USD',
            due_date: '2026-12-01'
        }
    }];

    await processDuePaymentReminders();

    assert.equal(state.adapterCalls.length, 1);
    assert.equal(state.sentMessages.length, 1);
    assert.equal(state.sentMessages[0].phone, '+5491199998888');
    const sentUpdate = state.updates.find((u) => u.id === 'rem_2');
    assert.ok(sentUpdate, 'debe marcar el recordatorio como enviado');
    assert.ok(sentUpdate.row.sent_at, 'el update debe traer sent_at');
});

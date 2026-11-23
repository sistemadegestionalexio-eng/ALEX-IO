/**
 * tests/paymentReminderServiceErrorHandling.test.js — A18, tanda 1
 * (18 nov 2026).
 *
 * processDuePaymentReminders() (services/paymentReminderService.js)
 * tenía 4 updates sin chequear `error`: el huérfano (acct null), el de
 * éxito (sent_at tras mandar el mensaje -- el más crítico: si fallaba en
 * silencio, el catch genérico podía tratarlo como "no se envió" y
 * reintentar, duplicando el mensaje), el de máximo de reintentos
 * alcanzado, y el de incremento de retry_count.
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
    console.error = (label, detail) => calls.push({ label, detail });
    return { calls, restore: () => { console.error = original; } };
}

/**
 * @param {object[]} reminderRows - filas devueltas por el select inicial
 * @param {function} updateErrorFor - (row) => error|null, para cada
 *   .update(row).eq('id', id) sobre `payment_reminders`
 * @param {boolean} [sendShouldThrow]
 */
function setupMocks({ reminderRows, updateErrorFor, sendShouldThrow = false }) {
    const updateCalls = [];
    const db = {
        from(table) {
            if (table === 'payment_reminders') {
                return {
                    select: () => ({
                        is: () => ({
                            lte: () => ({
                                limit: async () => ({ data: reminderRows, error: null })
                            })
                        })
                    }),
                    update: (row) => ({
                        eq: async (col, val) => {
                            updateCalls.push({ row, id: val });
                            return { data: null, error: updateErrorFor(row) };
                        }
                    })
                };
            }
            // business_settings (timezone), whatsapp_sessions (fallback instance) -- no relevantes acá
            return {
                select: () => ({
                    eq: () => ({
                        maybeSingle: async () => ({ data: null, error: null }),
                        eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) })
                    })
                })
            };
        }
    };

    mockModule('services/supabaseClient.js', { supabase: db, supabaseAdmin: db });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/whatsapp/whatsappRuntimeState.js', { whatsappSockets: new Map() });
    mockModule('services/whatsapp/instanceOwnership.js', { verifyInstanceOwnership: async () => true });
    mockModule('services/adapterFactory.js', {
        getAdapterByInstanceId: async () => ({
            sendMessage: async () => {
                if (sendShouldThrow) throw new Error('send failed (simulado)');
                return { success: true };
            }
        })
    });

    const { processDuePaymentReminders } = freshRequire('services/paymentReminderService.js');
    return { processDuePaymentReminders, updateCalls };
}

function baseReminder(overrides = {}) {
    return {
        id: 'rem-1',
        channel: 'whatsapp',
        scheduled_at: new Date().toISOString(),
        retry_count: 0,
        collections_accounts: {
            id: 'acct-1', tenant_id: 'tenant-1', instance_id: 'bot-1',
            debtor_name: 'Juan', phone: '5215512345678', amount_due: 100, currency: 'USD', due_date: '2026-12-01'
        },
        ...overrides
    };
}

test('reminder huérfano (sin cuenta) -- falla el update al marcarlo enviado: se loguea, no crashea el ciclo', async () => {
    const { processDuePaymentReminders } = setupMocks({
        reminderRows: [baseReminder({ collections_accounts: null })],
        updateErrorFor: () => PG_ERROR
    });
    const cap = captureConsoleError();
    try {
        await processDuePaymentReminders();
    } finally { cap.restore(); }

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error al marcar el huérfano debía loguearse con detalle real');
});

test('envío exitoso -- falla el update de sent_at: se loguea como riesgo de duplicado, NO cae en la lógica de reintento', async () => {
    const { processDuePaymentReminders, updateCalls } = setupMocks({
        reminderRows: [baseReminder()],
        updateErrorFor: (row) => ('sent_at' in row && !('error' in row)) ? PG_ERROR : null,
        sendShouldThrow: false
    });
    const cap = captureConsoleError();
    try {
        await processDuePaymentReminders();
    } finally { cap.restore(); }

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error al marcar sent_at tras un envío exitoso debía loguearse');
    // No debe haber ningún update de retry_count -- el mensaje SÍ se mandó.
    const retryUpdate = updateCalls.find(c => 'retry_count' in c.row);
    assert.equal(retryUpdate, undefined, 'un envío exitoso no debe disparar lógica de reintento aunque falle el update de sent_at');
});

test('envío falla, llega al máximo de reintentos -- falla el update que lo marca como fallido: se loguea', async () => {
    const { processDuePaymentReminders } = setupMocks({
        reminderRows: [baseReminder({ retry_count: 4 })], // 4+1 = 5 = MAX_RETRIES
        updateErrorFor: (row) => ('error' in row) ? PG_ERROR : null,
        sendShouldThrow: true
    });
    const cap = captureConsoleError();
    try {
        await processDuePaymentReminders();
    } finally { cap.restore(); }

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error al marcar como fallido tras agotar reintentos debía loguearse');
});

test('envío falla, todavía quedan reintentos -- falla el update de retry_count: se loguea', async () => {
    const { processDuePaymentReminders } = setupMocks({
        reminderRows: [baseReminder({ retry_count: 0 })],
        updateErrorFor: (row) => ('retry_count' in row) ? PG_ERROR : null,
        sendShouldThrow: true
    });
    const cap = captureConsoleError();
    try {
        await processDuePaymentReminders();
    } finally { cap.restore(); }

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error al guardar retry_count debía loguearse');
});

/**
 * tests/followUpApprovalErrorHandling.test.js — A18, tanda 2 (18 nov
 * 2026).
 *
 * resolveApprovalById() (followUpApproval.js) tenía 4 escrituras a
 * followup_approval_queue sin chequear `error`:
 * - 'expired': inofensivo si falla (el próximo intento vuelve a entrar
 *   a la misma rama) -- se loguea igual.
 * - 'rejected' (manual) y 'rejected' (opt-out): no se mandó nada, seguro
 *   reintentar -- si el write falla, se devuelve 'deferred' en vez de
 *   mentir con ok:true.
 * - 'sent': el más delicado -- el mensaje YA se mandó de verdad. Si este
 *   update falla, un segundo click en el link de aprobación podría
 *   reenviarlo (el ítem queda 'pending'). Se loguea fuerte + se notifica,
 *   sin deshacer ni reintentar el envío ya hecho.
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

/**
 * @param {Object} item - fila de followup_approval_queue a devolver
 * @param {boolean} [failUpdate] - si el .update() debe devolver error
 */
function setup(item, { failUpdate = false, optedOut = false, sendResult = { sent: true } } = {}) {
    const updateCalls = [];
    const notifications = [];
    const client = {
        from: () => ({
            select: () => ({
                eq: () => ({
                    maybeSingle: async () => ({ data: item, error: null })
                })
            }),
            update: (patch) => ({
                eq: () => {
                    updateCalls.push(patch);
                    return Promise.resolve({ data: failUpdate ? null : {}, error: failUpdate ? PG_ERROR : null });
                }
            })
        })
    };

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client });
    mockModule('services/optOutService.js', { isOptedOut: async () => optedOut });
    mockModule('services/ownerNotifyService.js', { notifyOwner: async () => {} });
    mockModule('utils/followupApprovalToken.js', { createApprovalToken: () => 'tok' });
    mockModule('services/followUp/followUpHelpers.js', { sendFollowUp: async () => sendResult });
    mockModule('services/notificationService.js', { createNotification: (n) => notifications.push(n) });

    const { resolveApprovalById } = freshRequire('services/followUp/followUpApproval.js');
    return { resolveApprovalById, updateCalls, notifications };
}

function pendingItem(overrides = {}) {
    return {
        id: 'item-1', tenant_id: 't1', phone: '+5491100000000', status: 'pending',
        expires_at: new Date(Date.now() + 3600000).toISOString(),
        draft_message: 'hola', instance_id: 'i1', last_message_at: null, template_name: null,
        ...overrides
    };
}

test("expired -- si el update falla, se loguea con detalle real (igual devuelve code:'expired', inofensivo reintentar)", async () => {
    const item = pendingItem({ expires_at: new Date(Date.now() - 1000).toISOString() });
    const { resolveApprovalById } = setup(item, { failUpdate: true });

    const cap = captureConsoleError();
    const result = await resolveApprovalById('item-1', 'approve');
    cap.restore();

    assert.equal(result.ok, false);
    assert.equal(result.code, 'expired');
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'el fallo al marcar expired debía loguearse con detalle real');
});

test("reject manual -- si el update falla, NO miente con ok:true -- devuelve deferred", async () => {
    const item = pendingItem();
    const { resolveApprovalById } = setup(item, { failUpdate: true });

    const cap = captureConsoleError();
    const result = await resolveApprovalById('item-1', 'reject');
    cap.restore();

    assert.deepEqual(result, { ok: false, code: 'deferred', reason: 'No se pudo registrar el rechazo (error de base). Reintentá en unos minutos.' });
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
});

test("reject manual -- si el update sale bien, ok:true como siempre (camino feliz intacto)", async () => {
    const item = pendingItem();
    const { resolveApprovalById } = setup(item, { failUpdate: false });

    const result = await resolveApprovalById('item-1', 'reject');
    assert.deepEqual(result, { ok: true, code: 'rejected' });
});

test("approve + opted_out -- si el update de rejected falla, se loguea (el resultado opted_out no cambia)", async () => {
    const item = pendingItem();
    const { resolveApprovalById } = setup(item, { failUpdate: true, optedOut: true });

    const cap = captureConsoleError();
    const result = await resolveApprovalById('item-1', 'approve');
    cap.restore();

    assert.deepEqual(result, { ok: false, code: 'opted_out' });
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real');
});

test("approve -- mensaje enviado, pero falla el update a 'sent' -- se loguea fuerte y se notifica (riesgo de reenvío si se repite la acción)", async () => {
    const item = pendingItem();
    const { resolveApprovalById, notifications } = setup(item, { failUpdate: true, sendResult: { sent: true } });

    const cap = captureConsoleError();
    const result = await resolveApprovalById('item-1', 'approve');
    cap.restore();

    // El envío ya ocurrió de verdad -- se sigue reportando éxito al caller.
    assert.deepEqual(result, { ok: true, code: 'sent' });
    const logged = cap.calls.flat().find(a => a && a.code === PG_ERROR.code);
    assert.ok(logged, 'debía loguearse con detalle real -- mensaje enviado sin registrar es grave');
    const notif = notifications.find(n => n.type === 'followup_approval_log_failed');
    assert.ok(notif, 'debe notificar -- riesgo de reenvío si se repite la acción');
});

test("approve -- mensaje enviado y update a 'sent' sale bien -- no loguea ni notifica nada", async () => {
    const item = pendingItem();
    const { resolveApprovalById, notifications } = setup(item, { failUpdate: false, sendResult: { sent: true } });

    const cap = captureConsoleError();
    const result = await resolveApprovalById('item-1', 'approve');
    cap.restore();

    assert.deepEqual(result, { ok: true, code: 'sent' });
    assert.equal(cap.calls.length, 0);
    assert.equal(notifications.length, 0);
});

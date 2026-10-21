/**
 * tests/alertRecipientsService.test.js — 21 octubre 2026
 *
 * Pedido explícito del dueño: "tú no tienes acceso a mi mail, tiene que
 * ser más dinámico" -- antes, a quién avisaban el test de estrés diario
 * y la auditoría de Moltbook dependía de SUPERADMIN_EMAILS (env var de
 * Render, solo editable entrando al dashboard). Esto separa esa
 * configuración en una tabla editable desde SuperAdmin, manteniendo
 * SUPERADMIN_EMAILS intacto para lo que sí es sensible (rol de acceso).
 *
 * Mismo patrón que el resto de la suite: mock vía require.cache, sin
 * pegarle a ninguna API real ni a Supabase real.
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

function makeBuilder(rows, capturedUpserts, capturedDeletes) {
    let op = 'select';
    let payload = null;
    const filters = [];
    const builder = {
        select() { return builder; },
        upsert(p) { op = 'upsert'; payload = p; return builder; },
        delete() { op = 'delete'; return builder; },
        eq(k, v) { filters.push([k, v]); return builder; },
        single() {
            if (op === 'upsert') {
                capturedUpserts.push(payload);
                return Promise.resolve({ data: payload, error: null });
            }
            return Promise.resolve({ data: rows[0], error: null });
        },
        then(resolve, reject) {
            if (op === 'delete') {
                capturedDeletes.push(filters[0]);
                Promise.resolve({ error: null }).then(resolve, reject);
                return;
            }
            Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        }
    };
    return builder;
}

function mockSupabase(rows, { enabled = true, upserts = [], deletes = [] } = {}) {
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: enabled,
        supabase: { from: () => makeBuilder(rows, upserts, deletes) },
        supabaseAdmin: null
    });
}

test('tabla vacía -- cae a SUPERADMIN_EMAILS (nunca se queda sin avisarle a nadie)', async () => {
    mockSupabase([]);
    mockModule('utils/adminConfig.js', { getConfiguredAdminEmails: () => ['respaldo@alexio.online'] });
    const { getAlertRecipients } = freshRequire('services/alertRecipientsService.js');

    const result = await getAlertRecipients();
    assert.deepEqual(result, ['respaldo@alexio.online']);
});

test('con destinatarios configurados -- devuelve esos, no el respaldo', async () => {
    mockSupabase([{ email: 'dueno@alexio.online' }, { email: 'otro@alexio.online' }]);
    mockModule('utils/adminConfig.js', { getConfiguredAdminEmails: () => ['respaldo@alexio.online'] });
    const { getAlertRecipients } = freshRequire('services/alertRecipientsService.js');

    const result = await getAlertRecipients();
    assert.deepEqual(result, ['dueno@alexio.online', 'otro@alexio.online']);
});

test('Supabase deshabilitado -- cae directo a SUPERADMIN_EMAILS sin intentar la DB', async () => {
    mockSupabase([{ email: 'no_deberia_verse@x.com' }], { enabled: false });
    mockModule('utils/adminConfig.js', { getConfiguredAdminEmails: () => ['respaldo@alexio.online'] });
    const { getAlertRecipients } = freshRequire('services/alertRecipientsService.js');

    const result = await getAlertRecipients();
    assert.deepEqual(result, ['respaldo@alexio.online']);
});

test('addAlertRecipient normaliza el email (minúscula, trim) y rechaza uno inválido', async () => {
    const upserts = [];
    mockSupabase([], { upserts });
    mockModule('utils/adminConfig.js', { getConfiguredAdminEmails: () => [] });
    const { addAlertRecipient } = freshRequire('services/alertRecipientsService.js');

    await addAlertRecipient('  Dueno@AlexIO.online  ', 'dueno@alexio.online');
    assert.equal(upserts.length, 1);
    assert.equal(upserts[0].email, 'dueno@alexio.online');
    assert.equal(upserts[0].added_by, 'dueno@alexio.online');

    await assert.rejects(() => addAlertRecipient('no-es-un-email'), /Email inválido/);
    assert.equal(upserts.length, 1, 'el email inválido no debe haber llegado a upsert');
});

test('removeAlertRecipient borra por email normalizado', async () => {
    const deletes = [];
    mockSupabase([], { deletes });
    mockModule('utils/adminConfig.js', { getConfiguredAdminEmails: () => [] });
    const { removeAlertRecipient } = freshRequire('services/alertRecipientsService.js');

    await removeAlertRecipient('  Otro@AlexIO.online ');
    assert.equal(deletes.length, 1);
    assert.deepEqual(deletes[0], ['email', 'otro@alexio.online']);
});

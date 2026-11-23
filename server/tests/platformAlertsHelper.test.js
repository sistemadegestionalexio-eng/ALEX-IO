/**
 * tests/platformAlertsHelper.test.js — A18, verdict del dueño (18 nov 2026).
 *
 * raise_platform_alert(kind, message, tenantId, metadata) -- helper
 * genérico pedido explícitamente en vez de "una ruta artesanal por
 * alerta". Nunca debe tirar (una alerta que falla no puede tumbar la
 * acción real que la disparó), y debe llegar a los dos canales:
 * sendAlert() (webhook inmediato) y la tabla platform_alerts (backlog
 * para reconciliar a mano).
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

test('raise_platform_alert llama sendAlert Y persiste en platform_alerts', async () => {
    const sendAlertCalls = [];
    const insertCalls = [];
    mockModule('services/alertService.js', {
        sendAlert: async (title, message, level, metadata) => { sendAlertCalls.push({ title, message, level, metadata }); }
    });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => ({
                insert: async (row) => { insertCalls.push({ table, row }); return { data: null, error: null }; }
            })
        },
        supabase: null
    });
    const { raise_platform_alert } = freshRequire('utils/platformAlerts.js');

    await raise_platform_alert('credits_not_applied', 'el cliente pagó y no recibió créditos', 'tenant-1', { amount: 1000 });

    assert.equal(sendAlertCalls.length, 1);
    assert.equal(sendAlertCalls[0].title, 'credits_not_applied');
    assert.equal(sendAlertCalls[0].level, 'CRITICAL');

    assert.equal(insertCalls.length, 1);
    assert.equal(insertCalls[0].table, 'platform_alerts');
    assert.equal(insertCalls[0].row.kind, 'credits_not_applied');
    assert.equal(insertCalls[0].row.tenant_id, 'tenant-1');
    assert.deepEqual(insertCalls[0].row.metadata, { amount: 1000 });
});

test('raise_platform_alert con tenantId null (alerta global) lo guarda como null, no inventa uno', async () => {
    const insertCalls = [];
    mockModule('services/alertService.js', { sendAlert: async () => {} });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: { from: (table) => ({ insert: async (row) => { insertCalls.push({ table, row }); return { data: null, error: null }; } }) },
        supabase: null
    });
    const { raise_platform_alert } = freshRequire('utils/platformAlerts.js');

    await raise_platform_alert('plan_config_write_failed', 'config global', null, {});

    assert.equal(insertCalls[0].row.tenant_id, null);
});

test('raise_platform_alert NUNCA tira, ni si sendAlert ni si el insert fallan', async () => {
    mockModule('services/alertService.js', { sendAlert: async () => { throw new Error('webhook caído'); } });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: { from: () => ({ insert: async () => ({ data: null, error: { message: 'permission denied', code: '42501' } }) }) },
        supabase: null
    });
    const { raise_platform_alert } = freshRequire('utils/platformAlerts.js');

    // Si esto tira, el test falla solo -- no hace falta un assert.doesNotReject
    // explícito, un await que rechaza ya revienta el test.
    await raise_platform_alert('kind_x', 'mensaje', 'tenant-1', {});
    assert.ok(true, 'no debe llegar a tirar aunque ambos canales fallen');
});

test('raise_platform_alert sin cliente de Supabase disponible (isSupabaseEnabled false) -- no tira, solo sendAlert', async () => {
    const sendAlertCalls = [];
    mockModule('services/alertService.js', { sendAlert: async (...args) => sendAlertCalls.push(args) });
    mockModule('services/supabaseClient.js', { supabaseAdmin: null, supabase: null });
    const { raise_platform_alert } = freshRequire('utils/platformAlerts.js');

    await raise_platform_alert('kind_x', 'mensaje', null, {});
    assert.equal(sendAlertCalls.length, 1);
});

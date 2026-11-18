/**
 * tests/dialerReconciliation.test.js — CP6 (17 nov 2026).
 *
 * Una fila de dialer_call_log podía quedar en 'initiated' para siempre
 * si el flujo se corta entre que Telnyx acepta la llamada y el evento
 * posterior real (ver outboundDialerService.js, mismo síntoma ya
 * documentado antes). Criterio de aceptación del dueño: una fila en
 * 'initiated' de más de 15 minutos pasa a 'unknown' y se alerta, en vez
 * de quedar abierta indefinidamente.
 *
 * Corre offline: supabaseClient/redisService/notificationService se
 * mockean vía require.cache, mismo patrón que los demás tests de este
 * directorio. redisService.redis: null hace que withLock() corra fn()
 * directo (fail-open fuera de producción), sin tocar Redis real.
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

function makeTrackingClient(rows) {
    const notifications = [];
    let lastUpdatePatch = null;
    let lastUpdateFilters = null;

    function from(table) {
        return {
            select() {
                return {
                    eq(k, v) {
                        return {
                            lt(k2, v2) {
                                return {
                                    limit() {
                                        return Promise.resolve({
                                            data: (rows[table] || []).filter(r => r[k] === v && r[k2] < v2),
                                            error: null
                                        });
                                    }
                                };
                            }
                        };
                    }
                };
            },
            update(patch) {
                lastUpdatePatch = patch;
                return {
                    in(idKey, ids) {
                        return {
                            eq(statusKey, requiredStatus) {
                                lastUpdateFilters = { idKey, ids, statusKey, requiredStatus };
                                let affected = 0;
                                for (const row of rows[table] || []) {
                                    if (ids.includes(row[idKey]) && row[statusKey] === requiredStatus) {
                                        Object.assign(row, patch);
                                        affected++;
                                    }
                                }
                                return Promise.resolve({ error: null, affected });
                            }
                        };
                    }
                };
            }
        };
    }
    return { client: { from }, notifications };
}

test('CP6: filas initiated de más de 15 min pasan a unknown y se alerta una vez por tenant', async () => {
    const now = Date.now();
    const old = new Date(now - 20 * 60 * 1000).toISOString(); // 20 min -- vencida
    const recent = new Date(now - 5 * 60 * 1000).toISOString(); // 5 min -- NO vencida
    const rows = {
        dialer_call_log: [
            { id: 'call1', tenant_id: 'tenantA', status: 'initiated', created_at: old },
            { id: 'call2', tenant_id: 'tenantA', status: 'initiated', created_at: old },
            { id: 'call3', tenant_id: 'tenantB', status: 'initiated', created_at: old },
            { id: 'call4', tenant_id: 'tenantA', status: 'initiated', created_at: recent }, // no debe tocarse
            { id: 'call5', tenant_id: 'tenantA', status: 'completed', created_at: old } // ya resuelta, no tocar
        ]
    };
    const { client } = makeTrackingClient(rows);
    const notifications = [];

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/notificationService.js', { createNotification: (n) => notifications.push(n) });

    const { reconcileStaleInitiatedCalls } = freshRequire('services/dialerReconciliationService.js');
    await reconcileStaleInitiatedCalls();

    assert.equal(rows.dialer_call_log.find(r => r.id === 'call1').status, 'unknown');
    assert.equal(rows.dialer_call_log.find(r => r.id === 'call2').status, 'unknown');
    assert.equal(rows.dialer_call_log.find(r => r.id === 'call3').status, 'unknown');
    assert.match(rows.dialer_call_log.find(r => r.id === 'call1').outcome.reason, /15 min/);

    assert.equal(rows.dialer_call_log.find(r => r.id === 'call4').status, 'initiated', 'menos de 15 min no se toca');
    assert.equal(rows.dialer_call_log.find(r => r.id === 'call5').status, 'completed', 'una fila ya resuelta no se toca');

    // Una alerta por tenant (agrupada), no una por llamada.
    assert.equal(notifications.length, 2);
    const forTenantA = notifications.find(n => n.tenantId === 'tenantA');
    const forTenantB = notifications.find(n => n.tenantId === 'tenantB');
    assert.match(forTenantA.message, /^2 llamada/);
    assert.match(forTenantB.message, /^1 llamada/);
});

test('CP6: nada vencido -> no actualiza ni notifica', async () => {
    const recent = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const rows = { dialer_call_log: [{ id: 'call1', tenant_id: 'tenantA', status: 'initiated', created_at: recent }] };
    const { client } = makeTrackingClient(rows);
    const notifications = [];

    mockModule('services/supabaseClient.js', { supabase: client, supabaseAdmin: client, isSupabaseEnabled: true });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/notificationService.js', { createNotification: (n) => notifications.push(n) });

    const { reconcileStaleInitiatedCalls } = freshRequire('services/dialerReconciliationService.js');
    await reconcileStaleInitiatedCalls();

    assert.equal(rows.dialer_call_log[0].status, 'initiated');
    assert.equal(notifications.length, 0);
});

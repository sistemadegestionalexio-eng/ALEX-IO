/**
 * tests/platformAlertsRoutes.test.js — A18, verdict del dueño (18 nov 2026).
 *
 * "increment_user_credits fallando significa que el cliente pagó y no
 * recibió créditos... tiene que entrar al panel de alertas de plataforma
 * para poder reconciliarse a mano." Este test cubre el panel en sí:
 * listar (con filtro resuelta/no resuelta) y marcar como reconciliada --
 * sin esto, platform_alerts sería otra tabla de solo-escritura que nadie
 * lee de vuelta, el mismo problema que tenía error_logs.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

function buildApp({ rows = [], updateError = null } = {}) {
    const updateCalls = [];
    // El código real hace: db.from('platform_alerts').select('*').order(...).limit(200)
    // y DESPUÉS, sobre lo que devuelve .limit(), encadena opcionalmente
    // .is('resolved_at', null) o .not('resolved_at', 'is', null) antes de
    // awaitearlo -- así que lo que devuelve .limit() tiene que ser
    // thenable por sí mismo (caso sin filtro) Y además exponer .is()/.not()
    // que devuelvan algo igual de thenable (caso con filtro).
    function makeFilterableResult(filterFn) {
        const resolve = async () => ({ data: filterFn ? rows.filter(filterFn) : rows, error: null });
        return {
            then: (res, rej) => resolve().then(res, rej),
            is: (col, val) => makeFilterableResult(r => r[col] === val),
            not: (col) => makeFilterableResult(r => r[col] !== null)
        };
    }
    const db = {
        from: (table) => ({
            select: () => ({
                order: () => ({
                    limit: () => makeFilterableResult(null)
                })
            }),
            insert: async () => ({ data: null, error: null }), // logAdminAction -- no relevante para estos tests
            update: (row) => ({
                eq: (col, val) => ({
                    is: async () => {
                        updateCalls.push({ row, col, val });
                        return { data: null, error: updateError };
                    }
                })
            })
        })
    };

    mockModule('services/supabaseClient.js', { supabaseAdmin: db, supabase: db });
    delete require.cache[require.resolve(path.join(__dirname, '..', 'routes/superadmin/_shared.js'))];
    const router = freshRequire('routes/superadmin/platformAlertsRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { email: 'admin@test.com' }; next(); });
    app.use('/', router);
    return { app, updateCalls };
}

async function httpGet(app, urlPath) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
        return { status: res.status, json: await res.json().catch(() => null) };
    } finally {
        server.close();
    }
}

async function httpPost(app, urlPath) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method: 'POST' });
        return { status: res.status, json: await res.json().catch(() => null) };
    } finally {
        server.close();
    }
}

test('GET /platform-alerts -- lista todas por defecto', async () => {
    const rows = [
        { id: 'a1', kind: 'increment_user_credits_rpc_failed', resolved_at: null },
        { id: 'a2', kind: 'plan_config_write_failed', resolved_at: '2026-11-18T00:00:00Z' }
    ];
    const { app } = buildApp({ rows });
    const res = await httpGet(app, '/platform-alerts');
    assert.equal(res.status, 200);
    assert.equal(res.json.alerts.length, 2);
});

test('GET /platform-alerts?resolved=false -- solo las pendientes de reconciliar', async () => {
    const rows = [
        { id: 'a1', kind: 'increment_user_credits_rpc_failed', resolved_at: null },
        { id: 'a2', kind: 'plan_config_write_failed', resolved_at: '2026-11-18T00:00:00Z' }
    ];
    const { app } = buildApp({ rows });
    const res = await httpGet(app, '/platform-alerts?resolved=false');
    assert.equal(res.status, 200);
    assert.equal(res.json.alerts.length, 1);
    assert.equal(res.json.alerts[0].id, 'a1');
});

test('POST /platform-alerts/:id/resolve -- marca resolved_at/resolved_by, no pisa una ya resuelta', async () => {
    const { app, updateCalls } = buildApp({});
    const res = await httpPost(app, '/platform-alerts/a1/resolve');
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(updateCalls.length, 1);
    assert.equal(updateCalls[0].row.resolved_by, 'admin@test.com');
    assert.ok(updateCalls[0].row.resolved_at);
    assert.equal(updateCalls[0].col, 'id');
    assert.equal(updateCalls[0].val, 'a1');
});

test('POST /platform-alerts/:id/resolve -- si falla el update, 500 (no success:true falso)', async () => {
    const { app } = buildApp({ updateError: { message: 'permission denied', code: '42501' } });
    const res = await httpPost(app, '/platform-alerts/a1/resolve');
    assert.equal(res.status, 500);
});

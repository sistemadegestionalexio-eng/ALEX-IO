/**
 * tests/superadminSplitAuth.test.js
 *
 * Refactor de estructura (21 octubre 2026, lote verde de archivos
 * monolíticos): superadmin.js pasó de implementar ~45 endpoints directo
 * a ser solo el router "padre" que monta 8 sub-routers por dominio
 * (server/routes/superadmin/*.js). El cambio crítico a confirmar con un
 * test real, no asumido: `router.use(requireSuperAdmin)` en el padre
 * sigue aplicándose ANTES de montar cualquier sub-router -- así que los
 * sub-routers heredan la protección sin tener que reaplicarla cada uno.
 *
 * Round-trip HTTP real (servidor Express real, app.listen(0) + fetch),
 * mismo patrón que tests/dialerSecurity.test.js -- pero acá se usa el
 * authenticateTenant REAL (no mockeado) con JWTs reales firmados con
 * getJwtSecret(), para probar la cadena completa authenticateTenant →
 * requireSuperAdmin → sub-router, no solo el guard en aislamiento.
 *
 * Solo se mockea services/supabaseClient.js (requerido indirectamente
 * por middleware/auth.js y por cada sub-router vía ./_shared) con un
 * builder genérico thenable -- ninguno de los 3 sub-routers probados
 * necesita datos reales para confirmar que el request LLEGÓ a su
 * handler real; alcanza con que la cadena de supabase-js no explote.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const jwt = require('jsonwebtoken');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

// ── Builder genérico de Supabase: cada método de cadena se devuelve a sí
// mismo, y el builder entero es "thenable" (resuelve a {data:null,
// error:null, count:0}) -- cubre select/eq/order/limit/gt/gte/in/range/
// update/delete/insert sin importar en qué orden se encadenen, porque
// `await` sobre un objeto con `.then` funciona igual que sobre una
// Promise real. single()/maybeSingle() terminan la cadena devolviendo
// una Promise real con la misma forma (ningún código bajo prueba
// necesita una fila real, todos manejan `data` ausente con `|| []`/`?.`).
function makeBuilder() {
    const b = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'gt', 'gte', 'in', 'range', 'update', 'delete', 'insert']) {
        b[m] = () => b;
    }
    b.single = () => Promise.resolve({ data: null, error: null });
    b.maybeSingle = () => Promise.resolve({ data: null, error: null });
    b.then = (onFulfilled, onRejected) =>
        Promise.resolve({ data: null, error: null, count: 0 }).then(onFulfilled, onRejected);
    return b;
}

mockModule('services/supabaseClient.js', {
    supabase: { from: () => makeBuilder() },
    supabaseAdmin: { from: () => makeBuilder() },
    isSupabaseEnabled: true
});

const { authenticateTenant, getJwtSecret } = require('../middleware/auth');
const superadminRouter = require('../routes/superadmin');

function buildApp() {
    const app = express();
    app.use(express.json());
    // Mismo mount exacto que index.js: authenticateTenant corre ANTES del
    // router padre, que a su vez aplica requireSuperAdmin antes de montar
    // cualquier sub-router.
    app.use('/api/superadmin', authenticateTenant, superadminRouter);
    return app;
}

function startServer(app) {
    return new Promise((resolve) => {
        const server = app.listen(0, () => resolve(server));
    });
}

async function request(server, method, urlPath, token) {
    const { port } = server.address();
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method, headers });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
}

const OWNER_TOKEN = jwt.sign(
    { tenantId: 'tenant_normal_x', email: 'owner@example.com', plan: 'PRO', role: 'OWNER' },
    getJwtSecret(),
    { expiresIn: '1h' }
);
const SUPERADMIN_TOKEN = jwt.sign(
    { tenantId: 'tenant_superadmin_x', email: 'admin@alex.io', plan: 'ENTERPRISE', role: 'SUPERADMIN' },
    getJwtSecret(),
    { expiresIn: '1h' }
);

let server;
test.before(async () => { server = await startServer(buildApp()); });
test.after(() => { server.close(); });

test('sin token -> 401 (AUTH_REQUIRED), nunca llega a ningún sub-router', async () => {
    const { status, body } = await request(server, 'PATCH', '/api/superadmin/alerts/abc', null);
    assert.equal(status, 401);
    assert.equal(body.code, 'AUTH_REQUIRED');
});

test('JWT válido pero role OWNER (no SUPERADMIN) -> 403 desde requireSuperAdmin, antes de overviewRoutes', async () => {
    const { status, body } = await request(server, 'PATCH', '/api/superadmin/alerts/abc', OWNER_TOKEN);
    assert.equal(status, 403);
    assert.match(body.error, /SuperAdmin/);
});

test('role OWNER también rechazado en engineApiKeysRoutes -- el guard del padre protege cualquier sub-router, no solo el primero', async () => {
    const { status } = await request(server, 'GET', '/api/superadmin/engine-api-keys/tenant_x', OWNER_TOKEN);
    assert.equal(status, 403);
});

test('role OWNER también rechazado en supportTicketsRoutes -- tercer sub-router, mismo guard heredado', async () => {
    const { status } = await request(server, 'GET', '/api/superadmin/support-tickets', OWNER_TOKEN);
    assert.equal(status, 403);
});

test('JWT real con role SUPERADMIN -> pasa el guard y llega al handler real de overviewRoutes (PATCH /alerts/:id)', async () => {
    const { status, body } = await request(server, 'PATCH', '/api/superadmin/alerts/abc', SUPERADMIN_TOKEN);
    assert.equal(status, 200);
    assert.equal(body.success, true);
});

test('JWT real con role SUPERADMIN -> llega al handler real de engineApiKeysRoutes (sub-router distinto)', async () => {
    const { status, body } = await request(server, 'GET', '/api/superadmin/engine-api-keys/tenant_x', SUPERADMIN_TOKEN);
    assert.equal(status, 200);
    assert.deepEqual(body.keys, []);
});

test('JWT real con role SUPERADMIN -> llega al handler real de supportTicketsRoutes (tercer sub-router)', async () => {
    const { status, body } = await request(server, 'GET', '/api/superadmin/support-tickets', SUPERADMIN_TOKEN);
    assert.equal(status, 200);
    assert.deepEqual(body.tickets, []);
});

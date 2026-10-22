/**
 * tests/adminRoutesAuth.test.js — 21 octubre 2026
 *
 * Refactor de estructura de adminRoutes.js (sección "lote verde" de
 * refactor de archivos monolíticos, CLAUDE.md): el archivo se dividió en
 * sub-routers por dominio bajo server/routes/admin/. Este test confirma
 * con evidencia real (round-trip HTTP real contra el router real
 * compuesto) que la auth SUPERADMIN sigue aplicando igual para 3
 * sub-routers representativos, tras la división -- no se asumió que
 * "debería funcionar" por cómo quedó montado.
 *
 * Mismo patrón de mock que el resto del proyecto (require.cache), sin
 * pegarle a ninguna API/DB real.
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

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_adminroutes_auth';

function signToken(payload) {
    return jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' });
}

function buildApp() {
    // Mock de Supabase: isSupabaseEnabled:true + supabaseAdmin real-ish
    // (solo lo que necesita GET /workers) para poder probar un 200 real
    // de punta a punta en al menos un sub-router, no solo el gate de auth.
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: { from: () => ({ select: async () => ({ data: [], error: null }) }) },
        supabaseAdmin: {
            from: (table) => ({
                select: async () => {
                    if (table === 'worker_capacity') return { data: [{ id: 'worker-01', current_bots: 3 }], error: null };
                    return { data: [], error: null };
                }
            })
        }
    });
    const adminRouter = freshRequire('routes/adminRoutes.js');
    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    return app;
}

async function get(app, urlPath, token) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, { headers });
        const body = await res.json().catch(() => null);
        return { status: res.status, body };
    } finally {
        server.close();
    }
}

const SUPERADMIN_TOKEN = () => signToken({ tenantId: 'admin_1', email: 'admin@alexio.online', role: 'SUPERADMIN' });
const TENANT_TOKEN = () => signToken({ tenantId: 'tenant_normal', email: 'cliente@x.com', role: 'OWNER' });

for (const routePath of ['/api/admin/workers', '/api/admin/moltbook/queue', '/api/admin/tenants']) {
    test(`GET ${routePath} -- sin token rechaza con 401`, async () => {
        const app = buildApp();
        const { status } = await get(app, routePath, null);
        assert.equal(status, 401);
    });

    test(`GET ${routePath} -- token de tenant normal (no SUPERADMIN) rechaza con 403`, async () => {
        const app = buildApp();
        const { status } = await get(app, routePath, TENANT_TOKEN());
        assert.equal(status, 403);
    });
}

test('GET /api/admin/workers -- token SUPERADMIN real pasa la auth y llega al handler real (200, datos reales del mock)', async () => {
    const app = buildApp();
    const { status, body } = await get(app, '/api/admin/workers', SUPERADMIN_TOKEN());
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data[0].id, 'worker-01');
});

test('GET /api/admin/moltbook/queue -- token SUPERADMIN real pasa la auth (llega al sub-router de moltbook)', async () => {
    const app = buildApp();
    const { status } = await get(app, '/api/admin/moltbook/queue', SUPERADMIN_TOKEN());
    // No se mockeó moltbookAgentService -- puede fallar en el handler real
    // (500) o responder según el servicio real, pero NUNCA 401/403: lo que
    // importa acá es confirmar que pasó la auth y llegó al sub-router.
    assert.notEqual(status, 401);
    assert.notEqual(status, 403);
});

test('GET /api/admin/tenants -- token SUPERADMIN real pasa la auth (llega al sub-router de tenants/sesiones)', async () => {
    const app = buildApp();
    const { status } = await get(app, '/api/admin/tenants', SUPERADMIN_TOKEN());
    assert.notEqual(status, 401);
    assert.notEqual(status, 403);
});

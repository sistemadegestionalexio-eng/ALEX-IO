/**
 * tests/leadSearchRoutes.test.js — 21 octubre 2026
 *
 * Round-trip HTTP real contra un servidor Express real montando el router
 * real de leadSearchRoutes.js -- req.tenant inyectado a mano (mismo
 * patrón que tests/dialerSecurity.test.js), servicios externos mockeados
 * vía require.cache. Sin pegarle a ninguna API real.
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

let currentPlan = 'PRO';
mockModule('utils/planResolver.js', { resolveTenantPlan: async () => currentPlan });

let serviceMock;
function resetServiceMock(overrides = {}) {
    serviceMock = {
        MAX_RESULTS_PER_SEARCH: 20,
        searchGoogleMaps: async () => [],
        searchLinkedinProfiles: async () => [],
        consumeLeadSearchQuota: async (tenantId, count) => ({ allowed: count, freeUsed: count, paidUsed: 0, freeLeadsRemaining: 50 - count, creditsBalance: 0 }),
        getLeadSearchStatus: async () => ({ freeLeadsUsed: 0, freeLeadsRemaining: 50, freeLeadsLifetimeCap: 50, creditsBalance: 0 }),
        ...overrides
    };
    mockModule('services/leadSearchService.js', serviceMock);
}
resetServiceMock();

// El router destructura las funciones del service AL REQUERIRLO -- hay que
// volver a requerirlo fresco después de cada resetServiceMock() (que
// reemplaza el módulo mockeado en require.cache) para que tome la versión
// vigente, no la de la primera vez que se evaluó.
function buildApp(tenantId = 'tenant_1', role = 'OWNER') {
    const leadSearchRouter = freshRequire('routes/saas/leadSearchRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: tenantId, role }; next(); });
    app.use('/lead-search', leadSearchRouter);
    return app;
}

async function call(app, method, urlPath, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

test.beforeEach(() => { currentPlan = 'PRO'; resetServiceMock(); });

test('GET /status -- FREE no está permitido por plan, pero igual devuelve el estado de cuota', async () => {
    currentPlan = 'FREE';
    const { status, body } = await call(buildApp(), 'GET', '/lead-search/status');
    assert.equal(status, 200);
    assert.equal(body.allowedByPlan, false);
    assert.equal(body.plan, 'FREE');
    assert.equal(body.freeLeadsRemaining, 50);
});

test('GET /status -- PRO permitido', async () => {
    const { status, body } = await call(buildApp(), 'GET', '/lead-search/status');
    assert.equal(status, 200);
    assert.equal(body.allowedByPlan, true);
});

test('POST /search -- plan FREE -> 403 INSUFFICIENT_PLAN, nunca llama al proveedor', async () => {
    currentPlan = 'FREE';
    let providerCalled = false;
    resetServiceMock({ searchGoogleMaps: async () => { providerCalled = true; return []; } });
    const { status, body } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'maps', query: 'dentista' });
    assert.equal(status, 403);
    assert.equal(body.code, 'INSUFFICIENT_PLAN');
    assert.equal(providerCalled, false);
});

test('POST /search -- mode inválido -> 400', async () => {
    const { status, body } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'twitter', query: 'x' });
    assert.equal(status, 400);
    assert.match(body.error, /mode/);
});

test('POST /search -- sin query -> 400', async () => {
    const { status } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'maps', query: '   ' });
    assert.equal(status, 400);
});

test('POST /search -- SUPERADMIN siempre permitido sin importar el plan real', async () => {
    currentPlan = 'FREE';
    resetServiceMock({ searchGoogleMaps: async () => [{ name: 'X', phone: '+5491100000000' }] });
    const { status } = await call(buildApp('tenant_admin', 'SUPERADMIN'), 'POST', '/lead-search/search', { mode: 'maps', query: 'dentista' });
    assert.equal(status, 200);
});

test('POST /search -- modo maps real, todo entra en la cuota -> 200 con los resultados', async () => {
    resetServiceMock({
        searchGoogleMaps: async ({ query, location }) => {
            assert.equal(query, 'dentista');
            assert.equal(location, 'Palermo');
            return [{ name: 'Dr. Pérez', phone: '+5491100000000', website: null, address: null, source: 'google_maps' }];
        }
    });
    const { status, body } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'maps', query: 'dentista', location: 'Palermo' });
    assert.equal(status, 200);
    assert.equal(body.results.length, 1);
    assert.equal(body.truncated, false);
    assert.equal(body.quota.freeLeadsUsed, 1);
});

test('POST /search -- Google Places sin API key configurada (provider lo tira) -> 503, no 500', async () => {
    resetServiceMock({ searchGoogleMaps: async () => { throw new Error('GOOGLE_PLACES_API_KEY no configurada -- x'); } });
    const { status } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'maps', query: 'dentista' });
    assert.equal(status, 503);
});

test('POST /search -- sin cuota ni créditos -> 402 NO_CREDITS', async () => {
    resetServiceMock({
        searchGoogleMaps: async () => [{ name: 'X', phone: '+5491100000000' }],
        consumeLeadSearchQuota: async () => ({ allowed: 0, freeUsed: 0, paidUsed: 0, freeLeadsRemaining: 0, creditsBalance: 0 })
    });
    const { status, body } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'maps', query: 'dentista' });
    assert.equal(status, 402);
    assert.equal(body.code, 'NO_CREDITS');
});

test('POST /search -- la cuota alcanza para menos de lo encontrado -> truncated:true', async () => {
    resetServiceMock({
        searchGoogleMaps: async () => [
            { name: 'A', phone: '+5491100000001' },
            { name: 'B', phone: '+5491100000002' },
            { name: 'C', phone: '+5491100000003' }
        ],
        consumeLeadSearchQuota: async () => ({ allowed: 2, freeUsed: 2, paidUsed: 0, freeLeadsRemaining: 48, creditsBalance: 0 })
    });
    const { status, body } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'maps', query: 'dentista' });
    assert.equal(status, 200);
    assert.equal(body.results.length, 2);
    assert.equal(body.truncated, true);
});

test('POST /search -- modo linkedin usa el provider correcto', async () => {
    let called = false;
    resetServiceMock({ searchLinkedinProfiles: async () => { called = true; return [{ name: 'Lucía', phone: null, email: 'l@x.com', source: 'linkedin' }]; } });
    const { status, body } = await call(buildApp(), 'POST', '/lead-search/search', { mode: 'linkedin', query: 'gerente de RRHH' });
    assert.equal(called, true);
    assert.equal(status, 200);
    assert.equal(body.results[0].phone, null);
});

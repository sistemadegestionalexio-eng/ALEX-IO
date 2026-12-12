/**
 * tests/healthVersion.test.js — pedido 4 del dueño (12 dic 2026).
 *
 * GET /health/version reemplaza el "curl a ciegas" de
 * .github/workflows/deploy-staging.yml: expone el commit REALMENTE en
 * ejecución (GIT_COMMIT, seteado por el paso SSH del deploy) para que el
 * workflow compare contra el commit que se acaba de desplegar, en vez de
 * confiar en un 200 que no dice qué versión responde.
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
async function getJson(app, urlPath) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
        return { status: res.status, body: await res.json() };
    } finally {
        server.close();
    }
}

test('GET /health/version -- devuelve el commit real cuando GIT_COMMIT está seteado', async () => {
    mockModule('services/supabaseClient.js', { supabase: null });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/campaignQueueService.js', { campaignQueue: null });
    const original = process.env.GIT_COMMIT;
    process.env.GIT_COMMIT = 'abc123deadbeef';

    const router = freshRequire('routes/healthRoutes.js');
    const app = express();
    app.use('/health', router);

    const { status, body } = await getJson(app, '/health/version');
    assert.equal(status, 200);
    assert.equal(body.commit, 'abc123deadbeef');

    if (original === undefined) delete process.env.GIT_COMMIT; else process.env.GIT_COMMIT = original;
});

test('GET /health/version -- sin GIT_COMMIT configurado, devuelve "unknown" (no explota)', async () => {
    mockModule('services/supabaseClient.js', { supabase: null });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/campaignQueueService.js', { campaignQueue: null });
    const original = process.env.GIT_COMMIT;
    delete process.env.GIT_COMMIT;

    const router = freshRequire('routes/healthRoutes.js');
    const app = express();
    app.use('/health', router);

    const { status, body } = await getJson(app, '/health/version');
    assert.equal(status, 200);
    assert.equal(body.commit, 'unknown');

    if (original !== undefined) process.env.GIT_COMMIT = original;
});

test('GET /health/version -- es público, no pide ADMIN_HEALTH_TOKEN', async () => {
    mockModule('services/supabaseClient.js', { supabase: null });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/campaignQueueService.js', { campaignQueue: null });
    const originalToken = process.env.ADMIN_HEALTH_TOKEN;
    process.env.ADMIN_HEALTH_TOKEN = 'secreto-de-produccion';

    const router = freshRequire('routes/healthRoutes.js');
    const app = express();
    app.use('/health', router);

    const { status } = await getJson(app, '/health/version');
    assert.equal(status, 200, 'a diferencia de /health/ready, /health/version no debe exigir el token');

    if (originalToken === undefined) delete process.env.ADMIN_HEALTH_TOKEN; else process.env.ADMIN_HEALTH_TOKEN = originalToken;
});

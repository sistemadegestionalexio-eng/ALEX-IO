/**
 * tests/ycloudBindByoMode.test.js — puntos 2, 4 y 7 del plan BYO de YCloud
 * (docs/PENDIENTES-ALEXIO.md punto 0, 12 dic 2026).
 *
 * POST /saas/ycloud/bind (routes/saas/ycloudRoutes.js):
 *  - modo `propia` sin apiKey -> 400, nunca intenta el bind.
 *  - modo `plataforma` para un tenant que no califica (no ENTERPRISE, no
 *    marca blanca) -> 403, el agujero de costo no se puede elegir por
 *    error ni por un tenant Starter/Pro.
 *  - modo `plataforma` para ENTERPRISE o marca blanca -> sigue andando
 *    igual que siempre (clave global).
 *  - modo `propia` con apiKey -> guarda ycloud_mode/ycloud_webhook_token y
 *    devuelve la URL/secreto del webhook para que el comercio los pegue en
 *    SU cuenta de YCloud.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

function mockModule(resolvedPath, exportsObj) {
    require.cache[resolvedPath] = { id: resolvedPath, filename: resolvedPath, loaded: true, exports: exportsObj };
}
function mockLocal(relFromServer, exportsObj) {
    mockModule(require.resolve(path.join(__dirname, '..', relFromServer)), exportsObj);
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}
function buildApp(router, mountPath, tenant) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = tenant; next(); });
    app.use(mountPath, router);
    return app;
}
async function postJson(app, urlPath, payload) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

function setupCommonMocks({ upserted } = {}) {
    mockLocal('utils/planChannelGate.js', { isChannelAllowedForPlan: () => true });
    mockLocal('utils/planBotLimit.js', { getBotLimit: () => 10, countTenantBots: async () => 0 });
    mockModule(require.resolve('axios'), {
        post: async () => ({ data: { id: 'phoneid_real', phoneNumber: '+549110000000' } }),
    });
    mockLocal('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: {
            from(table) {
                return {
                    select() { return this; },
                    eq() { return this; },
                    async maybeSingle() { return { data: null }; },
                    async upsert(row) {
                        if (upserted) upserted.push(row);
                        return { error: null };
                    },
                };
            },
        },
    });
}

test('modo propia sin apiKey -- 400, no llama a YCloud', async (t) => {
    setupCommonMocks();
    const router = freshRequire('routes/saas/ycloudRoutes.js');
    const app = buildApp(router, '/saas', { id: 'tenant_1', plan: 'STARTER' });

    const { status, body } = await postJson(app, '/saas/ycloud/bind', {
        wabaId: 'waba1', phoneNumberId: 'phone1', ycloudMode: 'propia'
    });

    assert.equal(status, 400);
    assert.equal(body.code, 'YCLOUD_OWN_API_KEY_MISSING');
});

test('modo plataforma para un tenant STARTER -- 403, no puede elegir la clave global', async (t) => {
    setupCommonMocks();
    const router = freshRequire('routes/saas/ycloudRoutes.js');
    const app = buildApp(router, '/saas', { id: 'tenant_1', plan: 'STARTER' });

    const { status, body } = await postJson(app, '/saas/ycloud/bind', {
        wabaId: 'waba1', phoneNumberId: 'phone1', ycloudMode: 'plataforma'
    });

    assert.equal(status, 403);
    assert.equal(body.code, 'YCLOUD_PLATFORM_MODE_NOT_ALLOWED');
});

test('modo plataforma para ENTERPRISE -- sigue andando con la clave global', async (t) => {
    const prevKey = process.env.YCLOUD_API_KEY;
    process.env.YCLOUD_API_KEY = 'clave-global-de-la-plataforma';
    t.after(() => { if (prevKey === undefined) delete process.env.YCLOUD_API_KEY; else process.env.YCLOUD_API_KEY = prevKey; });

    const upserted = [];
    setupCommonMocks({ upserted });
    const router = freshRequire('routes/saas/ycloudRoutes.js');
    const app = buildApp(router, '/saas', { id: 'tenant_ent', plan: 'ENTERPRISE' });

    const { status, body } = await postJson(app, '/saas/ycloud/bind', {
        wabaId: 'waba1', phoneNumberId: 'phone1', ycloudMode: 'plataforma'
    });

    assert.equal(status, 200);
    assert.equal(body.ycloudMode, 'plataforma');
    assert.equal(upserted[0].ycloud_mode, 'plataforma');
    assert.equal(upserted[0].ycloud_webhook_token, null);
});

test('modo plataforma para un tenant marca blanca (isWhiteLabelUser) aunque no sea ENTERPRISE -- permitido', async (t) => {
    const prevKey = process.env.YCLOUD_API_KEY;
    process.env.YCLOUD_API_KEY = 'clave-global-de-la-plataforma';
    t.after(() => { if (prevKey === undefined) delete process.env.YCLOUD_API_KEY; else process.env.YCLOUD_API_KEY = prevKey; });

    setupCommonMocks({ upserted: [] });
    const router = freshRequire('routes/saas/ycloudRoutes.js');
    const app = buildApp(router, '/saas', { id: 'tenant_wl', plan: 'PRO', isWhiteLabelUser: true });

    const { status } = await postJson(app, '/saas/ycloud/bind', {
        wabaId: 'waba1', phoneNumberId: 'phone1', ycloudMode: 'plataforma'
    });

    assert.equal(status, 200);
});

test('modo propia con apiKey -- guarda ycloud_mode/token y devuelve la URL + secreto del webhook', async (t) => {
    const upserted = [];
    setupCommonMocks({ upserted });
    const router = freshRequire('routes/saas/ycloudRoutes.js');
    const app = buildApp(router, '/saas', { id: 'tenant_byo', plan: 'STARTER' });

    const { status, body } = await postJson(app, '/saas/ycloud/bind', {
        wabaId: 'waba1', phoneNumberId: 'phone1', ycloudMode: 'propia', apiKey: 'clave-del-comercio'
    });

    assert.equal(status, 200);
    assert.equal(body.ycloudMode, 'propia');
    assert.ok(typeof body.webhookUrl === 'string' && body.webhookUrl.includes('/api/webhooks/ycloud/'));
    assert.ok(typeof body.webhookSecret === 'string' && body.webhookSecret.length > 0);

    assert.equal(upserted[0].ycloud_mode, 'propia');
    assert.ok(typeof upserted[0].ycloud_webhook_token === 'string' && upserted[0].ycloud_webhook_token.length > 0);

    const { decrypt } = require('../utils/encryptionHelper');
    const storedCreds = JSON.parse(decrypt(upserted[0].credentials_encrypted));
    assert.equal(storedCreds.apiKey, 'clave-del-comercio');
    assert.equal(storedCreds.webhookSecret, body.webhookSecret);
});

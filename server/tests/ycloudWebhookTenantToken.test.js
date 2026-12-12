/**
 * tests/ycloudWebhookTenantToken.test.js — puntos 3 y 7 del plan BYO de
 * YCloud (docs/PENDIENTES-ALEXIO.md punto 0, 12 dic 2026).
 *
 * POST /:tenantToken (routes/ycloudWebhook.js) tiene que resolver el
 * comercio por el token ANTES de verificar la firma -- mismo criterio que
 * ZN1: un token desconocido nunca debe llegar a comparar una firma.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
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
function buildApp(router, mountPath) {
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    app.use(mountPath, router);
    return app;
}
async function postRaw(app, urlPath, rawBody, headers = {}) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: rawBody,
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}
function signatureHeaderFor(secret, rawBody, timestamp = String(Date.now())) {
    const sig = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
    return `t=${timestamp},s=${sig}`;
}

function setupMocks({ sessionForToken = null } = {}) {
    mockModule('services/supabaseClient.js', {
        isSupabaseEnabled: true,
        supabase: {
            from(table) {
                assert.equal(table, 'whatsapp_sessions');
                return {
                    select() { return this; },
                    eq() { return this; },
                    async maybeSingle() { return { data: sessionForToken }; },
                };
            },
        },
    });

    const calls = [];
    mockModule('services/messageRouter.js', {
        createStandardizedMessage: (channel, from, text, extra) => ({ channel, from, text, ...extra }),
        handleIncomingMessage: async (msg) => { calls.push(msg); },
    });
    mockModule('services/webhookBroker.js', { resolveInstanceId: async () => null });

    return calls;
}

const inboundEventBody = JSON.stringify({
    type: 'whatsapp.inbound_message.received',
    whatsappInboundMessage: { wabaId: 'waba_byo', from: '5491100000000', text: { body: 'hola' }, wamid: 'wamid.1' },
});

test('token desconocido -- 404 sin verificar firma, no procesa el mensaje', async (t) => {
    const calls = setupMocks({ sessionForToken: null });
    const router = freshRequire('routes/ycloudWebhook.js');
    const app = buildApp(router, '/webhooks/ycloud');

    // Ni siquiera manda firma -- si el código verificara la firma antes de
    // resolver el token, esto daría 401/403, no 404.
    const { status, body } = await postRaw(app, '/webhooks/ycloud/token-que-no-existe', inboundEventBody);

    assert.equal(status, 404);
    assert.equal(calls.length, 0);
});

test('token conocido, firma inválida -- 401, no procesa el mensaje', async (t) => {
    const { encrypt } = require('../utils/encryptionHelper');
    const credentials = { apiKey: 'clave-del-comercio', webhookSecret: 'secreto-real-del-comercio' };
    const calls = setupMocks({
        sessionForToken: { instance_id: 'inst_byo_1', credentials_encrypted: encrypt(JSON.stringify(credentials)) },
    });
    const router = freshRequire('routes/ycloudWebhook.js');
    const app = buildApp(router, '/webhooks/ycloud');

    const badHeader = signatureHeaderFor('secreto-equivocado', inboundEventBody);
    const { status, body } = await postRaw(app, '/webhooks/ycloud/token-valido', inboundEventBody, { 'ycloud-signature': badHeader });

    assert.equal(status, 401);
    assert.equal(calls.length, 0);
});

test('token conocido, firma correcta con SU secreto -- 200, procesa el mensaje con su instance_id', async (t) => {
    const { encrypt } = require('../utils/encryptionHelper');
    const credentials = { apiKey: 'clave-del-comercio', webhookSecret: 'secreto-real-del-comercio' };
    const calls = setupMocks({
        sessionForToken: { instance_id: 'inst_byo_1', credentials_encrypted: encrypt(JSON.stringify(credentials)) },
    });
    const router = freshRequire('routes/ycloudWebhook.js');
    const app = buildApp(router, '/webhooks/ycloud');

    const goodHeader = signatureHeaderFor('secreto-real-del-comercio', inboundEventBody);
    const { status, body } = await postRaw(app, '/webhooks/ycloud/token-valido', inboundEventBody, { 'ycloud-signature': goodHeader });

    assert.equal(status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].instanceId, 'inst_byo_1');
    assert.equal(calls[0].text, 'hola');
});

test('modo plataforma (ruta global "/") sigue funcionando con el secreto global', async (t) => {
    const prevSecret = process.env.YCLOUD_WEBHOOK_SECRET;
    process.env.YCLOUD_WEBHOOK_SECRET = 'secreto-global-de-la-plataforma';
    t.after(() => {
        if (prevSecret === undefined) delete process.env.YCLOUD_WEBHOOK_SECRET; else process.env.YCLOUD_WEBHOOK_SECRET = prevSecret;
    });

    const calls = [];
    mockModule('services/messageRouter.js', {
        createStandardizedMessage: (channel, from, text, extra) => ({ channel, from, text, ...extra }),
        handleIncomingMessage: async (msg) => { calls.push(msg); },
    });
    mockModule('services/webhookBroker.js', { resolveInstanceId: async () => 'inst_plataforma_1' });

    const router = freshRequire('routes/ycloudWebhook.js');
    const app = buildApp(router, '/webhooks/ycloud');

    const goodHeader = signatureHeaderFor('secreto-global-de-la-plataforma', inboundEventBody);
    const { status } = await postRaw(app, '/webhooks/ycloud', inboundEventBody, { 'ycloud-signature': goodHeader });

    assert.equal(status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].instanceId, 'inst_plataforma_1');
});

/**
 * tests/webchatCrossTenant.test.js — 21 octubre 2026
 *
 * Auditoría externa (Codex), hallazgo crítico #3: `POST /api/webhooks/webchat`
 * es público (sin auth) y tanto `tenantId` como `instanceId` venían 100%
 * del body/query del visitante, sin verificar que la instancia reclamada
 * perteneciera de verdad al tenant declarado -- un atacante podía mandar
 * {tenantId:'propio', instanceId:'<bot real de otro tenant>'} y ese bot
 * ajeno respondía usando su prompt/personalidad real.
 *
 * Mismo hallazgo en `/webchat/voice`, variante más angosta:
 * `instanceId` ahí siempre es el bucket genérico fijo, pero el
 * `tenantId` del body igual se colaba como `tenantIdHint` en
 * instanceLoader.js para ese prefijo ('multi_').
 *
 * Round-trip HTTP real contra el router real, con `verifyInstanceOwnership`
 * y `messageRouter` mockeados vía require.cache -- sin pegarle a ninguna
 * API/DB real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

// LC1 (12 dic 2026): /webchat ahora exige un senderId firmado (ver
// utils/webchatSenderToken.js) -- estos tests mandaban un senderId
// crudo sin firma, así que todos pasan a dar 401 si no se les agrega una
// firma real. Se usa el módulo real (no mockeado): el hallazgo que este
// archivo prueba (instanceId cross-tenant) es independiente de la firma.
process.env.WEBCHAT_SENDER_SECRET = process.env.WEBCHAT_SENDER_SECRET || 'test_secret_webchat_sender';
const { signSenderId } = require('../utils/webchatSenderToken');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

function setupMocks({ ownedInstances = new Set() } = {}) {
    const processedMessages = [];
    mockModule('services/whatsapp/instanceOwnership.js', {
        verifyInstanceOwnership: async (instanceId, tenantId) => ownedInstances.has(`${instanceId}::${tenantId}`)
    });
    mockModule('services/supabaseClient.js', {
        supabase: {
            from: () => ({
                select: () => ({
                    or: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
                    eq: () => ({ eq: () => ({ like: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) })
                })
            })
        },
        isSupabaseEnabled: false
    });
    const messageRouterMock = {
        createStandardizedMessage: (platform, senderId, text, metadata) => ({ platform, senderId, text, metadata }),
        processMessageLocally: async (stdMessage) => {
            processedMessages.push(stdMessage);
            return { text: `eco: ${stdMessage.text}` };
        }
    };
    mockModule('services/messageRouter.js', messageRouterMock);
    return { processedMessages };
}

function buildApp() {
    const webhooksRouter = freshRequire('routes/webhooks-multi.js');
    const app = express();
    app.use(express.json());
    app.use('/api/webhooks', webhooksRouter);
    return app;
}

async function postJson(app, urlPath, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

test('POST /webchat -- instanceId real de OTRO tenant se ignora, cae al bucket genérico', async () => {
    const { processedMessages } = setupMocks({ ownedInstances: new Set(['bot_attacker::tenant_attacker']) });
    const app = buildApp();

    const { status, body } = await postJson(app, '/api/webhooks/webchat', {
        senderId: 'visitor_1',
        signature: signSenderId('tenant_attacker', 'visitor_1'),
        text: 'hola',
        tenantId: 'tenant_attacker',
        metadata: { instanceId: 'bot_victima_real' } // bot real de OTRO tenant, no de tenant_attacker
    });

    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(processedMessages.length, 1);
    assert.equal(processedMessages[0].metadata.instanceId, 'multi_web_default', 'nunca debe cargar el bot ajeno -- cae al genérico');
});

test('POST /webchat -- instanceId que SÍ pertenece al tenant declarado se respeta', async () => {
    const { processedMessages } = setupMocks({ ownedInstances: new Set(['bot_ventas_landing::tenant_superadmin']) });
    const app = buildApp();

    const { status } = await postJson(app, '/api/webhooks/webchat', {
        senderId: 'visitor_2',
        signature: signSenderId('tenant_superadmin', 'visitor_2'),
        text: 'hola',
        tenantId: 'tenant_superadmin',
        metadata: { instanceId: 'bot_ventas_landing' }
    });

    assert.equal(status, 200);
    assert.equal(processedMessages[0].metadata.instanceId, 'bot_ventas_landing', 'ownership real -- se respeta la instancia pedida');
});

test('POST /webchat -- sin instanceId reclamado, el bucket genérico sigue funcionando sin chequeo', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();

    const { status } = await postJson(app, '/api/webhooks/webchat', {
        senderId: 'visitor_3',
        signature: signSenderId('demo-tenant', 'visitor_3'),
        text: 'hola'
    });

    assert.equal(status, 200);
    assert.equal(processedMessages[0].metadata.instanceId, 'multi_web_default');
});

test('POST /webchat/voice -- un tenantId reclamado del body nunca afecta la personalidad cargada (bucket fijo)', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();

    const boundary = '----testBoundary';
    const body =
        `--${boundary}\r\nContent-Disposition: form-data; name="senderId"\r\n\r\nvoice_user\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="tenantId"\r\n\r\ntenant_attacker\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.webm"\r\nContent-Type: audio/webm\r\n\r\nFAKEAUDIO\r\n` +
        `--${boundary}--\r\n`;

    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/webhooks/webchat/voice`, {
            method: 'POST',
            headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
            body
        });
        await res.json().catch(() => null);
    } finally {
        server.close();
    }

    assert.equal(processedMessages.length, 1);
    assert.equal(processedMessages[0].metadata.tenantId, 'demo-tenant', 'el tenantId del body se ignora siempre para este bucket compartido');
    assert.equal(processedMessages[0].metadata.instanceId, 'multi_web_voice');
});

/**
 * tests/lc1WebchatSignature.test.js — LC1 (12 dic 2026).
 *
 * El widget de WebChat (público, sin JWT) mandaba senderId 100% elegido
 * por el visitante en /api/webhooks/webchat y en el evento de socket
 * webchat:join -- cualquiera podía mandar el senderId de OTRO visitante
 * real y secuestrar su hilo de conversación, o unirse a su room de
 * Socket.IO y escuchar en vivo las respuestas que le llegan al bot.
 *
 * Esta suite prueba el round-trip HTTP real: GET /webchat/session emite
 * un senderId firmado, POST /webchat lo exige (401 si falta/es inválido),
 * y /webchat/voice degrada a 'voice_user' en vez de rechazar (bucket
 * genérico compartido, sin datos reales de ningún tenant).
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

process.env.WEBCHAT_SENDER_SECRET = process.env.WEBCHAT_SENDER_SECRET || 'test_secret_webchat_sender_token';
const { signSenderId } = require('../utils/webchatSenderToken');

function setupMocks() {
    const processedMessages = [];
    mockModule('services/whatsapp/instanceOwnership.js', {
        verifyInstanceOwnership: async () => false
    });
    mockModule('services/supabaseClient.js', {
        supabase: { from: () => ({ select: () => ({ or: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) },
        isSupabaseEnabled: false
    });
    mockModule('services/messageRouter.js', {
        createStandardizedMessage: (platform, senderId, text, metadata) => ({ platform, senderId, text, metadata }),
        processMessageLocally: async (stdMessage) => {
            processedMessages.push(stdMessage);
            return { text: `eco: ${stdMessage.text}` };
        }
    });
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

async function getJson(app, urlPath) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

test('GET /webchat/session -- emite un senderId firmado válido para el tenant pedido', async () => {
    setupMocks();
    const app = buildApp();
    const { status, body } = await getJson(app, '/api/webhooks/webchat/session?tenantId=tenant_real');
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.ok(body.senderId);
    assert.ok(body.signature);
    assert.equal(body.signature, signSenderId('tenant_real', body.senderId));
});

test('POST /webchat -- senderId sin firma: 401 session_invalid, no procesa el mensaje', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();
    const { status, body } = await postJson(app, '/api/webhooks/webchat', {
        senderId: 'web_victima_real',
        text: 'hola',
        tenantId: 'tenant_real'
    });
    assert.equal(status, 401);
    assert.equal(body.error, 'session_invalid');
    assert.equal(processedMessages.length, 0);
});

test('POST /webchat -- senderId de OTRO visitante con firma inventada: 401, no procesa', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();
    // El atacante conoce el senderId real de otro visitante pero no tiene
    // su firma real -- inventa cualquier string.
    const { status } = await postJson(app, '/api/webhooks/webchat', {
        senderId: 'web_victima_real',
        signature: 'firma_inventada_por_el_atacante',
        text: 'hola',
        tenantId: 'tenant_real'
    });
    assert.equal(status, 401);
    assert.equal(processedMessages.length, 0);
});

test('POST /webchat -- senderId firmado correctamente para ese tenant: 200, procesa normal', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();
    const senderId = 'web_visitante_legitimo';
    const tenantId = 'tenant_real';
    const { status, body } = await postJson(app, '/api/webhooks/webchat', {
        senderId,
        signature: signSenderId(tenantId, senderId),
        text: 'hola',
        tenantId
    });
    assert.equal(status, 200);
    assert.equal(body.success, true);
    assert.equal(processedMessages[0].senderId, senderId);
});

test('POST /webchat -- la firma de un tenant no sirve para el mismo senderId bajo otro tenant', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();
    const senderId = 'web_visitante';
    const { status } = await postJson(app, '/api/webhooks/webchat', {
        senderId,
        signature: signSenderId('tenant_A', senderId), // firmado para A
        text: 'hola',
        tenantId: 'tenant_B' // pero se reclama para B
    });
    assert.equal(status, 401);
    assert.equal(processedMessages.length, 0);
});

test('POST /webchat/voice -- senderId sin firma válida degrada a voice_user en vez de rechazar (bucket genérico, no hay datos reales de ningún tenant)', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();

    const boundary = '----testBoundary';
    const body =
        `--${boundary}\r\nContent-Disposition: form-data; name="senderId"\r\n\r\nweb_victima_real\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="tenantId"\r\n\r\ntenant_real\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.webm"\r\nContent-Type: audio/webm\r\n\r\nFAKEAUDIO\r\n` +
        `--${boundary}--\r\n`;

    const server = app.listen(0);
    const { port } = server.address();
    try {
        await fetch(`http://127.0.0.1:${port}/api/webhooks/webchat/voice`, {
            method: 'POST',
            headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
            body
        });
    } finally {
        server.close();
    }

    assert.equal(processedMessages.length, 1);
    assert.equal(processedMessages[0].senderId, 'voice_user', 'senderId sin firmar nunca se usa tal cual -- cae al genérico');
});

test('POST /webchat/voice -- con firma válida, el senderId real sí se respeta', async () => {
    const { processedMessages } = setupMocks();
    const app = buildApp();
    const senderId = 'web_voz_legitimo';
    const tenantId = 'tenant_real';
    const signature = signSenderId(tenantId, senderId);

    const boundary = '----testBoundary';
    const body =
        `--${boundary}\r\nContent-Disposition: form-data; name="senderId"\r\n\r\n${senderId}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="signature"\r\n\r\n${signature}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="tenantId"\r\n\r\n${tenantId}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="a.webm"\r\nContent-Type: audio/webm\r\n\r\nFAKEAUDIO\r\n` +
        `--${boundary}--\r\n`;

    const server = app.listen(0);
    const { port } = server.address();
    try {
        await fetch(`http://127.0.0.1:${port}/api/webhooks/webchat/voice`, {
            method: 'POST',
            headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
            body
        });
    } finally {
        server.close();
    }

    assert.equal(processedMessages[0].senderId, senderId);
});

/**
 * tests/em1EmailInbound.test.js — EM1 (12 dic 2026).
 *
 * Dos hallazgos en server/routes/webhooks-email.js, encontrados al
 * investigar este ítem del plan ("SPF/DKIM + rate limit en correo
 * entrante"):
 *
 * 1. El webhook `email.received` de Resend NUNCA trae el cuerpo del mail
 *    (solo metadata) -- el código leía `payload.text/html/body`, que
 *    siempre son undefined, y caía silenciosamente al fallback del
 *    `subject` (agregado 7 jun 2026, commit dda9c98, "to prevent
 *    discarding blank test emails" -- un parche sobre el síntoma, no la
 *    causa real). Desde entonces el bot contestaba leyendo solo el
 *    asunto. Fix: pedir el contenido real con fetchReceivedEmail(emailId)
 *    (GET /emails/receiving/{id}), que también trae SPF/DKIM/DMARC.
 * 2. Cero rate limiting -- cada email dispara una llamada real a la IA +
 *    un envío real de reply, sin límite. Mismo patrón que
 *    checkWebchatRateLimit (webhooks-multi.js), adaptado a tenantId+
 *    fromEmail (acá `req.ip` siempre es la infraestructura de Resend, no
 *    el remitente real).
 *
 * Round-trip HTTP real contra el router real, con una firma Svix
 * genuina (mismo esquema que Resend usa) y todas las dependencias
 * externas (Resend, Supabase, alexBrain) mockeadas vía require.cache.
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

const WEBHOOK_SECRET = 'whsec_' + Buffer.from('test_resend_webhook_secret_123456').toString('base64');

function signSvix(secret, id, timestamp, rawBody) {
    const secretBytes = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
    const signedContent = `${id}.${timestamp}.${rawBody}`;
    const sig = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');
    return `v1,${sig}`;
}

function setupMocks({ tenant = { id: 'tenant_1', plan: 'PRO', company_name: 'Acme' }, receivedEmail, receivingError, aiReply = 'Respuesta de la IA' } = {}) {
    const sentReplies = [];
    const savedMessages = [];
    const aiCalls = [];

    mockModule('services/emailChannel.js', {
        resolveTenantFromEmail: async () => tenant,
        resolveInstanceForTenant: async () => (tenant ? { instance_id: 'inst_1', custom_prompt: '' } : null),
        saveEmailMessage: async (msg) => { savedMessages.push(msg); },
        sendEmailReply: async (opts) => { sentReplies.push(opts); return { success: true, id: 'resend_id_1' }; },
        fetchReceivedEmail: async (emailId) => {
            if (receivingError) return { error: receivingError };
            return { data: receivedEmail || { text: 'cuerpo real del email', html: null, authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } } };
        }
    });

    mockModule('services/alexBrain.js', {
        generateResponse: async (opts) => { aiCalls.push(opts); return { text: aiReply }; }
    });

    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: () => ({
                select: () => ({
                    eq: () => ({
                        maybeSingle: async () => ({ data: null, error: null }),
                        eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) })
                    })
                })
            })
        }
    });

    return { sentReplies, savedMessages, aiCalls };
}

function buildApp() {
    const webhookRouter = freshRequire('routes/webhooks-email.js');
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    app.use('/api/webhooks', webhookRouter);
    return app;
}

async function postInbound(app, payload) {
    const rawBody = JSON.stringify({ type: 'email.received', data: payload });
    const svixId = 'msg_test123';
    const svixTimestamp = String(Math.floor(Date.now() / 1000));
    const signature = signSvix(WEBHOOK_SECRET, svixId, svixTimestamp, rawBody);

    const server = app.listen(0);
    const { port } = server.address();
    try {
        await fetch(`http://127.0.0.1:${port}/api/webhooks/email`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'svix-id': svixId,
                'svix-timestamp': svixTimestamp,
                'svix-signature': signature
            },
            body: rawBody
        });
    } finally {
        server.close();
    }
    // Deja correr el procesamiento async disparado después del 200 inmediato.
    await new Promise(r => setTimeout(r, 50));
}

const basePayload = { email_id: 'email_123', from: 'cliente@real.com', to: ['bot-abc12345@alexio.online'], subject: 'Consulta' };

test('EM1 -- usa el cuerpo real de la Receiving API, no el asunto', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls } = setupMocks({
        receivedEmail: { text: 'Hola, quiero saber el precio del producto X', authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } }
    });
    const app = buildApp();
    await postInbound(app, basePayload);

    assert.equal(aiCalls.length, 1);
    assert.equal(aiCalls[0].message, 'Hola, quiero saber el precio del producto X');
});

test('EM1 -- si no hay email_id en el payload, no procesa (no puede pedir el cuerpo real)', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls } = setupMocks();
    const app = buildApp();
    await postInbound(app, { from: 'cliente@real.com', to: ['bot-abc12345@alexio.online'], subject: 'Consulta' });

    assert.equal(aiCalls.length, 0);
});

test('EM1 -- si la Receiving API falla, no procesa (no inventa un body)', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls } = setupMocks({ receivingError: 'timeout' });
    const app = buildApp();
    await postInbound(app, basePayload);

    assert.equal(aiCalls.length, 0);
});

test('EM1 -- DMARC fail: rechaza, no procesa ni responde (remitente probablemente falsificado)', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls, sentReplies } = setupMocks({
        receivedEmail: { text: 'hola', authentication: { spf: 'fail', dkim: 'fail', dmarc: 'fail' } }
    });
    const app = buildApp();
    await postInbound(app, basePayload);

    assert.equal(aiCalls.length, 0);
    assert.equal(sentReplies.length, 0);
});

test('EM1 -- SPF/DKIM fail SIN dmarc fail: se procesa igual (no bloquea remitentes con DNS incompleto)', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls } = setupMocks({
        receivedEmail: { text: 'hola', authentication: { spf: 'fail', dkim: 'gray', dmarc: 'unknown' } }
    });
    const app = buildApp();
    await postInbound(app, basePayload);

    assert.equal(aiCalls.length, 1);
});

test('EM1 -- dmarc pass siempre procesa normal', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls, sentReplies } = setupMocks();
    const app = buildApp();
    await postInbound(app, basePayload);

    assert.equal(aiCalls.length, 1);
    assert.equal(sentReplies.length, 1);
});

test('EM1 -- rate limit: el email número 11 en el mismo minuto para el mismo remitente+tenant no se procesa', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls } = setupMocks();
    const app = buildApp();

    for (let i = 0; i < 11; i++) {
        await postInbound(app, { ...basePayload, email_id: `email_${i}` });
    }

    assert.equal(aiCalls.length, 10, 'solo los primeros 10 deberían haber llamado a la IA');
});

test('EM1 -- el rate limit es por remitente -- otro fromEmail no se ve afectado por el límite del primero', async () => {
    process.env.RESEND_WEBHOOK_SECRET = WEBHOOK_SECRET;
    const { aiCalls } = setupMocks();
    const app = buildApp();

    for (let i = 0; i < 10; i++) {
        await postInbound(app, { ...basePayload, email_id: `email_a_${i}`, from: 'spammer@evil.com' });
    }
    await postInbound(app, { ...basePayload, email_id: 'email_b_1', from: 'otro_cliente@real.com' });

    assert.equal(aiCalls.length, 11);
});

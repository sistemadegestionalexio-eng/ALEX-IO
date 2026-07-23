/**
 * tests/line.webhook.test.js — suite del webhook de LINE reescrito (23 julio 2026).
 *
 * Corre offline (sin red, sin env, sin Supabase real): los módulos pesados se
 * mockean vía require.cache ANTES de requerir el router, y el servidor Express
 * de prueba replica el mismo express.json({verify}) global de index.js para
 * que req.rawBody exista igual que en producción.
 */
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

// ── Estado compartido de los mocks ────────────────────────────────────────
const state = {
    botRow: null,          // fila que devuelve el lookup de bots
    historyRows: [],       // filas que devuelve el select de messages
    inserts: [],           // inserts capturados (tabla + filas)
    upserts: [],           // upserts capturados
    updates: [],           // updates capturados
    updateReturn: [{ id: 'bot-1' }],
    aiCalls: [],           // llamadas a generateResponse
    axiosPosts: [],        // llamadas salientes a la API de LINE
    axiosGetResult: { data: { userId: 'U_line_bot', displayName: 'Test LINE Bot', followers: 3 } }
};

function resetState() {
    state.botRow = {
        id: 'bot-1', tenant_id: 'tenant-1', name: 'Clinica Test',
        prompt: 'Sos el asistente de Clinica Test.',
        line_channel_access_token: 'token-abc',
        line_channel_secret: 'secret-xyz'
    };
    state.historyRows = [];
    state.inserts = [];
    state.upserts = [];
    state.updates = [];
    state.updateReturn = [{ id: 'bot-1' }];
    state.aiCalls = [];
    state.axiosPosts = [];
}

// ── Mock de supabase: builder encadenable sin red ─────────────────────────
function makeBuilder(table) {
    const ctx = { table, op: 'select', filters: [] };
    const result = () => {
        if (ctx.op === 'insert') return { data: null, error: null };
        if (ctx.op === 'upsert') return { data: null, error: null };
        if (ctx.op === 'update') return { data: state.updateReturn, error: null };
        if (table === 'bots') {
            const idFilter = ctx.filters.find(f => f[0] === 'id');
            if (idFilter && state.botRow && state.botRow.id === idFilter[1]) {
                return { data: state.botRow, error: null };
            }
            return { data: null, error: null };
        }
        if (table === 'messages') return { data: state.historyRows, error: null };
        return { data: null, error: null };
    };
    const b = {
        select() { return b; },
        eq(k, v) { ctx.filters.push([k, v]); return b; },
        order() { return b; },
        limit() { return b; },
        insert(rows) { ctx.op = 'insert'; state.inserts.push({ table, rows }); return b; },
        upsert(row) { ctx.op = 'upsert'; state.upserts.push({ table, row }); return b; },
        update(row) { ctx.op = 'update'; state.updates.push({ table, row, filters: ctx.filters }); return b; },
        maybeSingle() { return Promise.resolve(result()); },
        then(onF, onR) { return Promise.resolve(result()).then(onF, onR); }
        // Nota deliberada: SIN .catch() — igual que el builder real de
        // supabase-js instalado; si el router lo encadenara, el test explota.
    };
    return b;
}

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

// ── Instalar mocks ANTES de requerir el router ────────────────────────────
mockModule('services/supabaseClient.js', {
    supabase: { from: makeBuilder },
    supabaseAdmin: { from: makeBuilder },
    isSupabaseEnabled: true
});
mockModule('services/alexBrain.js', {
    generateResponse: async (args) => {
        state.aiCalls.push(args);
        return { text: 'Respuesta real de la IA para ' + args.message };
    }
});
mockModule('services/inclusiveProfileService.js', {
    analyzeAndUpdateProfile: async () => ({ profile_type: 'standard' }),
    adaptResponse: (text) => ({ text }),
    setManualProfile: async () => ({})
});
mockModule('services/accessibilityIntent.js', {
    detectExplicitAccessibilityIntent: (text) => /soy sordo/i.test(text) ? 'deaf_or_hard_of_hearing' : null,
    CONFIRMATION_MESSAGES: { deaf_or_hard_of_hearing: 'Perfecto, te escribo siempre por texto.' }
});
// Fiel a la forma REAL: trackAIUsage es fire-and-forget y devuelve
// undefined, NO una Promise — un .catch() encadenado debe crashear acá
// igual que en producción (así este test atrapa ese bug, que ya ocurrió).
mockModule('services/aiCostTracker.js', { trackAIUsage: () => undefined });
mockModule('services/redisService.js', { redis: null });
mockModule('middleware/auth.js', {
    authenticateTenant: (req, res, next) => { req.tenant = { id: 'tenant-1', plan: 'ENTERPRISE', role: 'OWNER' }; next(); }
});

const axiosPath = require.resolve('axios');
require.cache[axiosPath] = {
    id: axiosPath, filename: axiosPath, loaded: true,
    exports: {
        post: async (url, body) => { state.axiosPosts.push({ url, body }); return { data: {} }; },
        get: async () => state.axiosGetResult
    }
};

const lineRouter = require('../routes/lineWebhook.js');
const { verifyLineSignature, mapHistoryRows } = lineRouter._internal;

// ── Servidor de prueba: mismo parser global que index.js ──────────────────
let server, baseUrl;
before(async () => {
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    app.use('/api/line/webhook', lineRouter);
    await new Promise(resolve => { server = app.listen(0, resolve); });
    baseUrl = `http://localhost:${server.address().port}`;
});
after(() => { server.closeAllConnections?.(); server.close(); });
beforeEach(resetState);

const CHANNEL_SECRET = 'secret-xyz';
function signedHeaders(bodyStr, secret = CHANNEL_SECRET) {
    return {
        'Content-Type': 'application/json',
        'x-line-signature': crypto.createHmac('SHA256', secret).update(Buffer.from(bodyStr)).digest('base64')
    };
}
function messagePayload(text) {
    return JSON.stringify({
        events: [{
            type: 'message',
            message: { type: 'text', text },
            source: { userId: 'Uclient1' },
            replyToken: 'rt-123'
        }]
    });
}
// El handler ackea 200 antes de procesar — esperar a que termine el trabajo async.
async function waitFor(cond, ms = 2000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
        if (cond()) return true;
        await new Promise(r => setTimeout(r, 25));
    }
    return cond();
}

describe('LINE webhook — unidades', () => {
    test('verifyLineSignature acepta la firma correcta y rechaza la incorrecta', () => {
        const body = Buffer.from('{"events":[]}');
        const good = crypto.createHmac('SHA256', 's3c').update(body).digest('base64');
        assert.equal(verifyLineSignature(body, good, 's3c'), true);
        assert.equal(verifyLineSignature(body, good, 'otro-secreto'), false);
        assert.equal(verifyLineSignature(body, 'firma-basura', 's3c'), false);
        assert.equal(verifyLineSignature(body, good, null), false, 'sin secreto = fail closed');
        assert.equal(verifyLineSignature(body, null, 's3c'), false, 'sin firma = fail closed');
    });

    test('mapHistoryRows mapea direction al formato role/content en orden cronologico', () => {
        const rows = [ // llegan DESC (mas nuevo primero), deben salir ASC
            { direction: 'OUTBOUND', content: 'respuesta' },
            { direction: 'INBOUND', content: 'pregunta' }
        ];
        assert.deepEqual(mapHistoryRows(rows), [
            { role: 'user', content: 'pregunta' },
            { role: 'assistant', content: 'respuesta' }
        ]);
        assert.deepEqual(mapHistoryRows(null), []);
    });
});

describe('LINE webhook — flujo HTTP completo', () => {
    test('mensaje firmado: responde 200, llama a la IA con el prompt del bot, responde por LINE y loguea con el esquema real', async () => {
        const body = messagePayload('hola, quiero un turno');
        const res = await fetch(baseUrl + '/api/line/webhook?botId=bot-1', {
            method: 'POST', headers: signedHeaders(body), body
        });
        assert.equal(res.status, 200);

        assert.ok(await waitFor(() => state.axiosPosts.length > 0), 'la respuesta a LINE nunca se envio');
        assert.equal(state.aiCalls.length, 1);
        assert.equal(state.aiCalls[0].botConfig.customPrompt, 'Sos el asistente de Clinica Test.');
        assert.equal(state.aiCalls[0].botConfig.tenantId, 'tenant-1');

        const reply = state.axiosPosts[0];
        assert.ok(reply.url.includes('api.line.me'));
        assert.equal(reply.body.replyToken, 'rt-123');
        assert.match(reply.body.messages[0].text, /Respuesta real de la IA/);

        const msgInsert = state.inserts.find(i => i.table === 'messages');
        assert.ok(msgInsert, 'no se loguearon mensajes');
        const [inbound, outbound] = msgInsert.rows;
        assert.equal(inbound.direction, 'INBOUND');
        assert.equal(outbound.direction, 'OUTBOUND');
        assert.equal(inbound.message_type, 'text');
        assert.equal(inbound.tenant_id, 'tenant-1');
        assert.equal(inbound.role, undefined, 'la columna role no existe en la tabla real');
    });

    test('firma invalida: ackea 200 pero NO procesa nada (fail closed)', async () => {
        const body = messagePayload('mensaje falsificado');
        const res = await fetch(baseUrl + '/api/line/webhook?botId=bot-1', {
            method: 'POST', headers: signedHeaders(body, 'secreto-equivocado'), body
        });
        assert.equal(res.status, 200);
        await new Promise(r => setTimeout(r, 300));
        assert.equal(state.aiCalls.length, 0, 'la IA no debe llamarse con firma invalida');
        assert.equal(state.axiosPosts.length, 0, 'no debe responderse nada a LINE');
        assert.equal(state.inserts.length, 0, 'no debe loguearse nada');
    });

    test('ping de verificacion de LINE (events vacios) responde 200 sin procesar', async () => {
        const body = JSON.stringify({ events: [] });
        const res = await fetch(baseUrl + '/api/line/webhook', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body
        });
        assert.equal(res.status, 200);
        await new Promise(r => setTimeout(r, 200));
        assert.equal(state.aiCalls.length, 0);
    });

    test('bot inexistente: 200 sin crash y sin respuesta', async () => {
        const body = messagePayload('hola');
        const res = await fetch(baseUrl + '/api/line/webhook?botId=bot-fantasma', {
            method: 'POST', headers: signedHeaders(body), body
        });
        assert.equal(res.status, 200);
        await new Promise(r => setTimeout(r, 300));
        assert.equal(state.aiCalls.length, 0);
        assert.equal(state.axiosPosts.length, 0);
    });

    test('declaracion explicita de accesibilidad corta el turno sin llamar a la IA', async () => {
        const body = messagePayload('hola, soy sordo');
        await fetch(baseUrl + '/api/line/webhook?botId=bot-1', {
            method: 'POST', headers: signedHeaders(body), body
        });
        assert.ok(await waitFor(() => state.axiosPosts.length > 0), 'no se confirmo el perfil');
        assert.equal(state.aiCalls.length, 0, 'la IA no debe llamarse en la declaracion');
        assert.match(state.axiosPosts[0].body.messages[0].text, /texto/);
    });
});

describe('LINE set-webhook', () => {
    test('guarda credenciales SIN la columna provider (no existe en bots) y devuelve pasos manuales', async () => {
        const res = await fetch(baseUrl + '/api/line/webhook/set-webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ botId: 'bot-1', channelAccessToken: 'tok', channelSecret: 'sec', channelId: 'ch-1' })
        });
        const data = await res.json();
        assert.equal(res.status, 200);
        assert.equal(data.success, true);
        assert.equal(data.manual_step_required, true);

        const upd = state.updates.find(u => u.table === 'bots');
        assert.ok(upd, 'no se ejecuto el update de bots');
        assert.equal(upd.row.provider, undefined, 'provider no existe en la tabla real, no debe mandarse');
        assert.equal(upd.row.line_channel_access_token, 'tok');
        assert.equal(upd.row.line_webhook_registered, true);
        assert.deepEqual(upd.filters, [['id', 'bot-1'], ['tenant_id', 'tenant-1']], 'debe filtrar por tenant (aislamiento)');
    });

    test('bot ajeno o inexistente devuelve 404 generico', async () => {
        state.updateReturn = []; // el update no matchea ninguna fila
        const res = await fetch(baseUrl + '/api/line/webhook/set-webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ botId: 'bot-de-otro', channelAccessToken: 'tok', channelSecret: 'sec' })
        });
        assert.equal(res.status, 404);
    });

    test('faltan campos requeridos -> 400', async () => {
        const res = await fetch(baseUrl + '/api/line/webhook/set-webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ botId: 'bot-1' })
        });
        assert.equal(res.status, 400);
    });
});

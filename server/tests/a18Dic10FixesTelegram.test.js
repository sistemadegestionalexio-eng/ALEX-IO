/**
 * tests/a18Dic10FixesTelegram.test.js — 10 dic 2026.
 *
 * Cuarta tanda de fixes de la auditoría A18 de hoy: el incremento de
 * monthly_messages_used en telegramWebhook.js usaba
 * `.then(() => {}).catch(() => {})` -- no atrapa un error resuelto por
 * Postgrest, solo una excepción real. Es el ÚNICO incremento de uso para
 * el canal Telegram (a diferencia de index.js, que tiene un RPC atómico
 * y esto solo como fallback) -- si fallaba seguido, un tenant por
 * Telegram podía superar el límite de mensajes de su plan sin que nadie
 * se entere. Ahora loguea el error en vez de tragarlo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}
function chain(resolveValue) {
    const node = {
        select: () => node, eq: () => node, order: () => node, limit: () => node,
        single: async () => resolveValue,
    };
    return node;
}

async function waitFor(predicate, { timeoutMs = 2000, intervalMs = 20 } = {}) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (predicate()) return true;
        await new Promise((r) => setTimeout(r, intervalMs));
    }
    return false;
}

test('POST /telegram/webhook -- si falla el incremento de monthly_messages_used, lo loguea (antes se tragaba en silencio)', async () => {
    mockPackage('express-rate-limit', () => (_req, _res, next) => next());
    mockPackage('axios', { post: async () => ({ data: { ok: true } }) });
    mockModule('services/redisService.js', { redis: null });
    mockModule('services/alexBrain.js', { generateResponse: async () => ({ reply: 'Hola, ¿en qué te ayudo?' }) });
    mockModule('services/inclusiveProfileService.js', {
        analyzeAndUpdateProfile: async () => ({ profile_type: 'standard' }),
        adaptResponse: (text) => ({ text }),
        setManualProfile: async () => {},
    });
    mockModule('services/accessibilityIntent.js', {
        detectExplicitAccessibilityIntent: () => null,
        CONFIRMATION_MESSAGES: {},
    });
    mockModule('middleware/auth.js', { authenticateTenant: (_req, _res, next) => next() });

    const botRow = {
        id: 'bot1',
        tenant_id: 't1',
        name: 'Bot de prueba',
        telegram_bot_token: 'tok123',
        users: { id: 't1', plan: 'pro', monthly_messages_used: 5, monthly_message_limit: 1000 },
    };

    mockModule('services/supabaseClient.js', {
        supabase: {
            from: (table) => {
                if (table === 'bots') return chain({ data: botRow, error: null });
                if (table === 'telegram_sessions') return { upsert: async () => ({ error: null }) };
                if (table === 'messages') return { ...chain({ data: [], error: null }), insert: async () => ({ error: null }) };
                if (table === 'users') {
                    // Promesa real -- el código real encadena
                    // .then(cb).catch(cb2) sobre esto, que solo funciona si
                    // es un thenable/promise de verdad (no un objeto plano).
                    return { update: () => ({ eq: () => Promise.resolve({ error: { message: 'disco lleno' } }) }) };
                }
                throw new Error(`tabla inesperada en el test: ${table}`);
            },
            rpc: async () => ({ error: null }),
        },
        supabaseAdmin: null,
    });

    const router = freshRequire('routes/telegramWebhook.js');
    const app = express();
    app.use(express.json());
    app.use('/telegram', router);

    const server = app.listen(0);
    const { port } = server.address();

    const errorCalls = [];
    const originalConsoleError = console.error;
    console.error = (...args) => errorCalls.push(args);

    try {
        process.env.TELEGRAM_WEBHOOK_SECRET = '';
        process.env.NODE_ENV = 'test';

        const res = await fetch(`http://127.0.0.1:${port}/telegram/?botId=bot1`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: {
                    chat: { id: 555, type: 'private' },
                    text: 'hola',
                    from: { id: 555, username: 'tester', first_name: 'Test', language_code: 'es' },
                },
            }),
        });
        assert.equal(res.status, 200, 'Telegram siempre debe recibir 200 inmediatamente');

        const logged = await waitFor(() =>
            errorCalls.some((call) => String(call[0] || '').includes('[Telegram] No se pudo incrementar monthly_messages_used'))
        );
        assert.ok(logged, `debería haber logueado el fallo del incremento. Logs capturados: ${JSON.stringify(errorCalls)}`);
    } finally {
        console.error = originalConsoleError;
        server.closeAllConnections();
        server.close();
    }
});

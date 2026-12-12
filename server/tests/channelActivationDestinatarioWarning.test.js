/**
 * tests/channelActivationDestinatarioWarning.test.js — ítem 6 de
 * docs/PENDIENTES-ALEXIO.md, parte 2.
 *
 * POST /saas/channels/:channel/activate (routes/saas/channelOverviewRoutes.js)
 * nunca escribe webhook_url ni owner_email en whatsapp_sessions -- si un lead
 * de ese canal llega a score >= 60, hotLeadAlertService no tiene a quién
 * avisarle. Este test confirma que la activación avisa de eso en la misma
 * respuesta, en vez de que el dueño se entere recién cuando ya perdió una
 * venta.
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
function buildApp(router, mountPath, tenantId) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: tenantId, role: 'OWNER', plan: 'PRO' }; next(); });
    app.use(mountPath, router);
    return app;
}
async function postJson(app, urlPath) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method: 'POST' });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.close();
    }
}

test('POST /saas/channels/telegram/activate -- avisa que no hay destinatario para alertas de lead caliente', async (t) => {
    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    const prevUsername = process.env.TELEGRAM_BOT_USERNAME;
    process.env.TELEGRAM_BOT_TOKEN = 'fake-token';
    process.env.TELEGRAM_BOT_USERNAME = 'alexio_test_bot';
    t.after(() => {
        process.env.TELEGRAM_BOT_TOKEN = prevToken;
        process.env.TELEGRAM_BOT_USERNAME = prevUsername;
    });

    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from(table) {
                return {
                    upsert: async () => ({ error: null }),
                };
            },
        },
    });
    mockModule('utils/planChannelGate.js', { isChannelAllowedForPlan: () => true });
    mockModule('utils/channelLinkToken.js', { createChannelStartToken: () => 'fake-token-123' });

    const router = freshRequire('routes/saas/channelOverviewRoutes.js');
    const app = buildApp(router, '/saas', 'tenant_sin_destinatario');

    const { status, body } = await postJson(app, '/saas/channels/telegram/activate');

    assert.equal(status, 200);
    assert.ok(body.success);
    assert.ok(
        typeof body.warning === 'string' && /sin.*destinatario|sin.*avisar|no.*se.*va.*a.*avisar/i.test(body.warning),
        `se esperaba un warning sobre falta de destinatario, se recibió: ${JSON.stringify(body)}`
    );
});

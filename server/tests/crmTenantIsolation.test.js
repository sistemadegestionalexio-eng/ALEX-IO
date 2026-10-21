/**
 * tests/crmTenantIsolation.test.js — 21 octubre 2026
 *
 * Auditoría externa (Codex), hallazgo crítico #2: `POST /api/crm/leads`
 * armaba `{tenant_id: req.tenant.id, ...req.body}` -- al expandir
 * `req.body` DESPUÉS de `tenant_id`, un cliente autenticado podía mandar
 * `{tenant_id: "<uuid de otro tenant>", remote_jid: "..."}` y
 * crear/pisar un lead en el CRM de OTRO tenant (crmProService.js usa
 * `tenant_id` tanto para buscar el lead existente como para el
 * `onConflict` del upsert real).
 *
 * Round-trip HTTP real contra el router real de crm.js, con
 * crmProService.js mockeado vía require.cache (mismo patrón que
 * tests/dialerSecurity.test.js) -- sin pegarle a ninguna base real.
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

function buildApp(tenantId, upsertCalls) {
    mockModule('services/crmProService.js', {
        upsertLeadPro: async (payload) => {
            upsertCalls.push(payload);
            return { id: 'lead_1', ...payload };
        }
    });
    const crmRouter = freshRequire('routes/crm.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: tenantId, role: 'OWNER' }; next(); });
    app.use('/crm', crmRouter);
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

test('POST /crm/leads -- un tenant_id en el body ajeno al tenant autenticado se ignora por completo', async () => {
    const upsertCalls = [];
    const app = buildApp('tenant_a', upsertCalls);

    const { status, body } = await postJson(app, '/crm/leads', {
        tenant_id: 'tenant_b_evil', // intento de inyección
        remote_jid: '5491100000000@s.whatsapp.net',
        name: 'Lead de prueba'
    });

    assert.equal(status, 200);
    assert.equal(upsertCalls.length, 1);
    assert.equal(upsertCalls[0].tenant_id, 'tenant_a', 'siempre el tenant autenticado, nunca el del body');
    assert.equal(upsertCalls[0].remote_jid, '5491100000000@s.whatsapp.net', 'los campos legítimos sí pasan');
    assert.equal(upsertCalls[0].name, 'Lead de prueba');
});

test('POST /crm/leads -- sin tenant_id en el body funciona igual (caso normal)', async () => {
    const upsertCalls = [];
    const app = buildApp('tenant_a', upsertCalls);

    const { status } = await postJson(app, '/crm/leads', {
        remote_jid: '5491100000001@s.whatsapp.net',
        name: 'Lead normal',
        temperature: 'HOT'
    });

    assert.equal(status, 200);
    assert.equal(upsertCalls[0].tenant_id, 'tenant_a');
    assert.equal(upsertCalls[0].temperature, 'HOT');
});

test('POST /crm/leads -- todos los campos reales permitidos llegan intactos', async () => {
    const upsertCalls = [];
    const app = buildApp('tenant_a', upsertCalls);

    await postJson(app, '/crm/leads', {
        remote_jid: 'x@s.whatsapp.net',
        instance_id: 'v5_abc',
        name: 'N', email: 'e@x.com', phone: '54911', temperature: 'WARM',
        score: 42, summary: 'resumen', tags: ['a', 'b'], stage: 'engaged',
        extra_campo_no_permitido: 'no debería llegar'
    });

    const call = upsertCalls[0];
    assert.equal(call.instance_id, 'v5_abc');
    assert.equal(call.email, 'e@x.com');
    assert.equal(call.phone, '54911');
    assert.equal(call.score, 42);
    assert.deepEqual(call.tags, ['a', 'b']);
    assert.equal(call.stage, 'engaged');
    assert.equal(call.extra_campo_no_permitido, undefined, 'solo se aceptan los campos reales de upsertLeadPro');
});

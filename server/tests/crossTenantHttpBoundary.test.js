/**
 * tests/crossTenantHttpBoundary.test.js — ítem 4 de docs/PENDIENTES-ALEXIO.md.
 *
 * Los tests existentes prueban servicios (crmTenantIsolation.test.js cubre
 * la inyección de tenant_id en el BODY de POST /crm/leads; webchatCrossTenant
 * .test.js cubre el envío de mensajes a un instanceId ajeno). Lo que faltaba:
 * un round-trip HTTP real contra endpoints de LECTURA por :id -- confirmar
 * que pedir el recurso de OTRO tenant da 404, no sus datos, y tampoco un 200
 * vacío (que podría significar que la consulta no filtró de verdad).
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

test('GET /crm/leads/:id -- un lead de OTRO tenant da 404, no sus datos', async () => {
    // Mismo filtro que el servicio real (crmProService.getLeadDetail):
    // .eq('id', leadId).eq('tenant_id', tenantId) -- replicado en memoria
    // acá para no pegarle a Supabase.
    const LEADS = {
        lead_a: { id: 'lead_a', tenant_id: 'tenant_a', name: 'Cliente de A' },
        lead_b: { id: 'lead_b', tenant_id: 'tenant_b', name: 'Cliente de B' },
    };
    mockModule('services/crmProService.js', {
        getLeadDetail: async (leadId, tenantId) => {
            const lead = LEADS[leadId];
            if (!lead || lead.tenant_id !== tenantId) throw new Error('Lead no encontrado');
            return { ...lead, notes: [] };
        }
    });
    const crmRouter = freshRequire('routes/crm.js');
    const app = buildApp(crmRouter, '/crm', 'tenant_a');

    const ajeno = await getJson(app, '/crm/leads/lead_b');
    assert.equal(ajeno.status, 404, 'un lead de otro tenant no debe dar 200');
    assert.ok(!ajeno.body?.name, 'no debe filtrar el nombre del cliente de otro tenant');

    const propio = await getJson(app, '/crm/leads/lead_a');
    assert.equal(propio.status, 200, 'el propio lead sigue funcionando (esto no es un 404 total por error del mock)');
    assert.equal(propio.body.name, 'Cliente de A');
});

test('GET /saas/analytics/:instanceId -- un bot de OTRO tenant da 404, no su volumen/intención', async () => {
    const SESSIONS = { bot_a: 'tenant_a', bot_b: 'tenant_b' };
    mockModule('services/whatsapp/instanceOwnership.js', {
        verifyInstanceOwnership: async (instanceId, tenantId) => SESSIONS[instanceId] === tenantId,
    });
    mockModule('services/supabaseClient.js', {
        supabase: {
            from: () => ({
                select: () => ({
                    eq: () => ({
                        gte: async () => ({ data: [{ direction: 'INBOUND', content: 'hola', created_at: new Date().toISOString() }] }),
                    }),
                }),
            }),
        },
        isSupabaseEnabled: true,
    });
    mockModule('services/intentClassifier.js', { classifyInboundIntent: () => 'ventas' });

    const analyticsRouter = freshRequire('routes/saas/analyticsRoutes.js');
    const app = buildApp(analyticsRouter, '/saas', 'tenant_a');

    const ajeno = await getJson(app, '/saas/analytics/bot_b');
    assert.equal(ajeno.status, 404, 'un bot de otro tenant no debe dar 200');
    assert.equal(ajeno.body?.error, 'Bot no encontrado');

    const propio = await getJson(app, '/saas/analytics/bot_a');
    assert.equal(propio.status, 200);
    assert.ok(propio.body.success);
});

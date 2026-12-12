/**
 * tests/cp2cp3CampaignDedupThrottle.test.js — CP2/CP3 (12 dic 2026).
 *
 * routes/leadsAndBroadcast.js POST /broadcast (el sistema real de
 * campañas -- campaignRoutes.js's /broadcast legacy queda shadowed por
 * el mount order en index.js, confirmado, no se toca acá) no tenía
 * ninguna protección contra:
 *   CP2a) el mismo teléfono repetido en `recipients` (lista sucia) --
 *         se encolaba y se cobraba dos veces por la misma persona real.
 *   CP2b) doble-click / reintento de red del frontend repitiendo el
 *         mismo request completo -- creaba una campaña nueva y cobraba
 *         créditos de nuevo por el mismo envío exacto.
 *   CP3)  nada frenaba la creación repetida de campañas en sí (distinto
 *         del pacing de ENVÍO por mensaje, que ya existe vía
 *         computeAntiBanDelay/campaign_lock y no se toca acá).
 *
 * Round-trip HTTP real contra el router real, con las dependencias
 * externas (Supabase, campaignQueueService, addonAccess, instanceLoader)
 * mockeadas vía require.cache.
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

function chain(resolveValue) {
    const node = {
        select: () => node, eq: () => node, order: () => node, limit: () => node,
        maybeSingle: async () => resolveValue,
        single: async () => resolveValue,
    };
    return node;
}

function setupMocks({ creditsBalance = 1000 } = {}) {
    const enqueued = [];
    const balanceUpdates = [];

    mockModule('services/addonAccess.js', { hasAddon: async () => true, hasAddonForTenant: async () => true });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => ({ id: 'i1', provider: 'baileys' }) });
    mockModule('services/campaignQueueService.js', {
        enqueueCampaignMessage: async (tenantId, campaignId, instanceId, recipient, message) => {
            enqueued.push({ tenantId, campaignId, instanceId, recipient, message });
        }
    });
    mockModule('utils/platformAlerts.js', { raise_platform_alert: async () => {} });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => {
                if (table === 'users') {
                    return {
                        ...chain({ data: { campaign_credits_balance: creditsBalance }, error: null }),
                        update: (patch) => ({ eq: async () => { balanceUpdates.push(patch); return { error: null }; } })
                    };
                }
                if (table === 'whatsapp_sessions') return chain({ data: { instance_id: 'i1' }, error: null });
                if (table === 'campaigns') return { upsert: async () => ({ error: null }) };
                if (table === 'business_settings') return chain({ data: null, error: null });
                throw new Error(`tabla inesperada en el test: ${table}`);
            }
        }
    });

    return { enqueued, balanceUpdates };
}

function buildApp() {
    const router = freshRequire('routes/leadsAndBroadcast.js');
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.tenant = { id: 't1', closerMode: false }; next(); });
    app.use('/api/saas', router);
    return app;
}

async function postBroadcast(app, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/saas/broadcast`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json };
    } finally {
        server.closeAllConnections();
        server.close();
    }
}

const waitAsyncEnqueue = () => new Promise(r => setTimeout(r, 30));

test('CP2a -- el mismo teléfono repetido en recipients se deduplica, no se cobra ni se encola dos veces', async () => {
    const { enqueued, balanceUpdates } = setupMocks();
    const app = buildApp();

    const { status, body } = await postBroadcast(app, {
        instanceId: 'i1',
        message: 'hola',
        recipients: [{ phone: '555111222' }, { phone: '555-111-222' }, { phone: '555333444' }]
    });
    await waitAsyncEnqueue();

    assert.equal(status, 200);
    assert.equal(body.duplicatesDropped, 1, 'debería reportar 1 duplicado descartado');
    assert.equal(enqueued.length, 2, 'solo 2 destinatarios únicos deberían haberse encolado');
    assert.equal(balanceUpdates[0].campaign_credits_balance, 998, 'el descuento de créditos debe reflejar 2, no 3');
});

test('CP2a -- tolera recipients como strings sueltos (compat), dedup sigue funcionando', async () => {
    const { enqueued } = setupMocks();
    const app = buildApp();

    const { status, body } = await postBroadcast(app, {
        instanceId: 'i1', message: 'hola',
        recipients: ['5551112222', '5551112222', '5559998888']
    });
    await waitAsyncEnqueue();

    assert.equal(status, 200);
    assert.equal(body.duplicatesDropped, 1);
    assert.equal(enqueued.length, 2);
});

test('CP2a -- recipients sin ningún teléfono válido: 400, no crea campaña', async () => {
    const { enqueued } = setupMocks();
    const app = buildApp();

    const { status } = await postBroadcast(app, { instanceId: 'i1', message: 'hola', recipients: [{ phone: '' }, { name: 'sin telefono' }] });

    assert.equal(status, 400);
    assert.equal(enqueued.length, 0);
});

test('CP2b -- reenviar el MISMO request (doble-click/reintento) devuelve la campaña ya creada, no cobra ni encola de nuevo', async () => {
    const { enqueued, balanceUpdates } = setupMocks();
    const app = buildApp();

    const payload = { instanceId: 'i1', message: 'hola a todos', recipients: [{ phone: '555111222' }, { phone: '555333444' }] };
    const first = await postBroadcast(app, payload);
    await waitAsyncEnqueue();
    const second = await postBroadcast(app, payload);
    await waitAsyncEnqueue();

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(second.body.duplicate, true, 'la segunda respuesta debe marcarse como duplicado detectado');
    assert.equal(second.body.campaignId, first.body.campaignId, 'debe devolver el mismo campaignId, no uno nuevo');
    assert.equal(enqueued.length, 2, 'no debería haber encolado una segunda vez');
    assert.equal(balanceUpdates.length, 1, 'no debería haber descontado créditos una segunda vez');
});

test('CP2b -- el MISMO destinatario pero con mensaje DISTINTO no se trata como duplicado (firma distinta) -- lo frena CP3 (throttle), no el dedup', async () => {
    // Si la firma NO distinguiera el mensaje, esta segunda request caería
    // en la rama de "duplicado" (200, duplicate:true, mismo campaignId).
    // En cambio debe tratarse como una campaña nueva de verdad -- y por
    // eso es CP3 (throttle de creación) quien la frena, no CP2b.
    const { enqueued } = setupMocks();
    const app = buildApp();

    const base = { instanceId: 'i1', recipients: [{ phone: '555111222' }] };
    const first = await postBroadcast(app, { ...base, message: 'mensaje A' });
    await waitAsyncEnqueue();
    const second = await postBroadcast(app, { ...base, message: 'mensaje B' });
    await waitAsyncEnqueue();

    assert.equal(first.status, 200);
    assert.notEqual(second.body.duplicate, true, 'no debería tratarse como el mismo envío -- el contenido es distinto');
    assert.equal(second.status, 429, 'al no ser duplicado, la segunda creación tan seguida la frena el throttle de CP3');
    assert.equal(enqueued.length, 1, 'solo la primera campaña debería haberse encolado');
});

test('CP3 -- throttle de creación: dos campañas DISTINTAS (contenido distinto) en menos de 10s -- la segunda se frena por rate limit, no por dedup', async () => {
    setupMocks();
    const app = buildApp();

    const first = await postBroadcast(app, { instanceId: 'i1', message: 'campaña 1', recipients: [{ phone: '555111222' }] });
    const second = await postBroadcast(app, { instanceId: 'i1', message: 'campaña 2 completamente distinta', recipients: [{ phone: '555999888' }] });

    assert.equal(first.status, 200);
    assert.equal(second.status, 429);
    assert.equal(second.body.code, 'CAMPAIGN_CREATE_RATE_LIMITED');
});

test('CP3 -- el rate limit de creación es por tenant -- otro tenant no se ve afectado', async () => {
    setupMocks();
    const router = freshRequire('routes/leadsAndBroadcast.js');
    const app = express();
    app.use(express.json());
    let tenantId = 't1';
    app.use((req, _res, next) => { req.tenant = { id: tenantId, closerMode: false }; next(); });
    app.use('/api/saas', router);

    const first = await postBroadcast(app, { instanceId: 'i1', message: 'hola', recipients: [{ phone: '555111222' }] });
    tenantId = 't2';
    const second = await postBroadcast(app, { instanceId: 'i1', message: 'hola', recipients: [{ phone: '555111222' }] });

    assert.equal(first.status, 200);
    assert.equal(second.status, 200, 'otro tenant no debería estar limitado por la ventana del primero');
});

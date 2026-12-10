/**
 * tests/a18Dic10FixesBatch2.test.js — 10 dic 2026.
 *
 * Segunda tanda de fixes de la auditoría A18 de hoy:
 *  1) whatsappCallingService.initiateCall() -- si falla el insert que
 *     registra la llamada real de Telnyx, antes quedaba sin rastro --
 *     ahora devuelve trackingFailed:true y loguea fuerte, sin tirar (la
 *     llamada ya salió, no hay nada que revertir).
 *  2) routes/leadsAndBroadcast.js POST /broadcast -- si falla el
 *     descuento de créditos de campaña, antes nadie se enteraba --
 *     ahora dispara raise_platform_alert (el mensaje ya se mandó, no se
 *     puede revertir la campaña, pero sí avisar para reconciliar a mano).
 *  3) routes/metaAuthRoutes.js DELETE /disconnect -- si falla el update
 *     que revoca el acceso a Meta, antes igual se devolvía success:true.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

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
mockPackage('express-rate-limit', () => (_req, _res, next) => next());

// Chain genérica que soporta cualquier orden de select/eq/order/limit y
// resuelve en el terminal (maybeSingle/single) con el valor dado --
// evita tener que replicar exactamente cada cadena real del servicio.
function chain(resolveValue) {
    const node = {
        select: () => node, eq: () => node, order: () => node, limit: () => node,
        insert: () => node,
        maybeSingle: async () => resolveValue,
        single: async () => resolveValue,
    };
    return node;
}

test('whatsappCallingService.initiateCall -- si falla el insert, devuelve trackingFailed:true sin tirar (la llamada real ya salió)', async () => {
    mockPackage('axios', {
        post: async () => ({ data: { data: { call_control_id: 'cc_123' } } }),
    });
    // adapterFactory.js arrastra ~15 adapters de canal (Baileys, Telnyx,
    // Discord, etc.) que entre todos dejan timers/conexiones reales
    // abiertas y cuelgan el proceso después del test. initiateCall() no
    // los necesita para el flujo que se está probando acá.
    mockModule('services/adapterFactory.js', { getAdapterByInstanceId: async () => null });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => {
                if (table === 'whatsapp_call_permissions') return chain({ data: { id: 'perm1', grant_expires_at: new Date(Date.now() + 3600000).toISOString() }, error: null });
                if (table === 'business_settings') return chain({ data: { telnyx_whatsapp_calling_connection_id: 'conn1' }, error: null });
                if (table === 'bots') return chain({ data: { telnyx_phone_number: '+15550001111' }, error: null });
                if (table === 'whatsapp_calls') return chain({ data: null, error: { message: 'timeout guardando la llamada' } });
                throw new Error(`tabla inesperada en el test: ${table}`);
            },
        },
        supabase: null,
    });
    process.env.TELNYX_API_KEY = 'test-key';

    const { initiateCall } = freshRequire('services/whatsappCallingService.js');
    const result = await initiateCall({ tenantId: 't1', instanceId: 'i1', phone: '5551234567', leadId: 'l1' });

    assert.equal(result.initiated, true, 'la llamada real salió, initiated debe seguir en true');
    assert.equal(result.trackingFailed, true, 'debe señalar que el registro en la base falló');
});

test('routes/metaAuthRoutes.js DELETE /disconnect -- responde 500 (no success:true) si falla el update que revoca el acceso', async () => {
    const express = require('express');
    mockModule('middleware/auth.js', {
        authenticateTenant: (req, _res, next) => { req.tenant = { id: 't1' }; next(); },
        requireRole: () => (_req, _res, next) => next(),
        getJwtSecret: () => 'test-secret',
    });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => {
                if (table === 'meta_accounts') {
                    return { update: () => ({ eq: async () => ({ error: { message: 'conexion perdida' } }) }) };
                }
                throw new Error(`no debería llegar a actualizar ${table} si meta_accounts ya falló`);
            },
        },
    });

    const router = freshRequire('routes/metaAuthRoutes.js');
    const app = express();
    app.use(express.json());
    app.use('/api/meta/auth', router);

    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/meta/auth/disconnect`, { method: 'DELETE' });
        const body = await res.json();
        assert.equal(res.status, 500, 'no debería responder success si el update de revocación falló');
        assert.notEqual(body.success, true);
    } finally {
        server.closeAllConnections();
        server.close();
    }
});

test('routes/leadsAndBroadcast.js POST /broadcast -- si falla el descuento de créditos, dispara raise_platform_alert', async () => {
    const express = require('express');
    const alerts = [];
    mockModule('utils/platformAlerts.js', {
        raise_platform_alert: async (kind, message, tenantId, metadata) => { alerts.push({ kind, message, tenantId, metadata }); },
    });
    mockModule('services/addonAccess.js', {
        hasAddon: async () => true,
        hasAddonForTenant: async () => true,
    });
    mockModule('services/instanceLoader.js', { loadInstanceConfig: async () => ({ id: 'i1' }) });
    mockModule('services/campaignQueueService.js', { enqueueCampaignMessage: async () => {} });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: (table) => {
                if (table === 'users') {
                    return { ...chain({ data: { campaign_credits_balance: 1000 }, error: null }), update: () => ({ eq: async () => ({ error: { message: 'disco lleno' } }) }) };
                }
                if (table === 'whatsapp_sessions') return chain({ data: { instance_id: 'i1' }, error: null });
                if (table === 'campaigns') return { upsert: async () => ({ error: null }) };
                throw new Error(`tabla inesperada en el test: ${table}`);
            },
        },
    });

    const router = freshRequire('routes/leadsAndBroadcast.js');
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.tenant = { id: 't1', closerMode: false }; next(); });
    app.use('/api/saas', router);

    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/saas/broadcast`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ instanceId: 'i1', recipients: ['5551112222'], message: 'hola' }),
        });
        assert.equal(res.status, 200, 'la campaña ya se manda igual -- no se revierte por un fallo en el descuento');
        assert.equal(alerts.length, 1, 'debería haber avisado por platform_alerts al fallar el descuento de créditos');
        assert.equal(alerts[0].kind, 'campaign_credit_deduction_failed');
    } finally {
        server.closeAllConnections();
        server.close();
    }
});

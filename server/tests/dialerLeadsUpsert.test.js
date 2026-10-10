/**
 * tests/dialerLeadsUpsert.test.js — auditoría 43277ea, bug #3.
 *
 * POST /api/saas/dialer/campaigns/sales hacía upsert en `leads` con
 * instance_id:'outbound_dialer' (constante COMPARTIDA por todos los
 * tenants) y onConflict:'instance_id,remote_jid' -- si el tenant A cargaba
 * el mismo teléfono que el tenant B, el upsert pisaba el lead de B y le
 * cambiaba el tenant_id a A (UNIQUE(instance_id, remote_jid) real en
 * producción, sql/08). El fix usa onConflict:'tenant_id,remote_jid' (mismo
 * patrón que leadProcessor.js, constraint ya real en producción,
 * sql/21_FIX_LEADS_UPSERT_MISSING_CONSTRAINT.sql).
 *
 * El mock de abajo simula de verdad el comportamiento de un UNIQUE
 * constraint real según qué columnas declare `onConflict` -- con el
 * onConflict viejo ('instance_id,remote_jid') este test fallaría (el lead
 * de B terminaría con tenant_id:'tenant_a'); con el fix actual, cada
 * tenant mantiene su propio lead aislado.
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

// ── Mock de `leads` que respeta de verdad el UNIQUE constraint declarado
// en `onConflict` (simula lo que haría Postgres real) ───────────────────
const leadsTable = []; // [{ id, tenant_id, instance_id, remote_jid, phone, name }]
let nextId = 1;

function leadsBuilder() {
    const ctx = { filters: [] };
    const b = {
        select() { return b; },
        eq(k, v) { ctx.filters.push([k, v]); return b; },
        upsert(row, opts) {
            const conflictKeys = (opts?.onConflict || '').split(',').map((s) => s.trim()).filter(Boolean);
            const existing = conflictKeys.length
                ? leadsTable.find((r) => conflictKeys.every((k) => r[k] === row[k]))
                : null;

            let saved;
            if (existing) {
                Object.assign(existing, row); // mismo comportamiento real de un UPSERT: pisa el registro que matchea el conflicto
                saved = existing;
            } else {
                saved = { id: `lead_${nextId++}`, ...row };
                leadsTable.push(saved);
            }

            return {
                select() {
                    return { single() { return Promise.resolve({ data: { id: saved.id }, error: null }); } };
                }
            };
        }
    };
    return b;
}

mockModule('services/supabaseClient.js', {
    supabase: { from: (table) => (table === 'leads' ? leadsBuilder() : { select() { return this; }, eq() { return this; }, maybeSingle() { return Promise.resolve({ data: null, error: null }); } }) },
    supabaseAdmin: { from: (table) => (table === 'leads' ? leadsBuilder() : { select() { return this; }, eq() { return this; }, maybeSingle() { return Promise.resolve({ data: null, error: null }); } }) },
    isSupabaseEnabled: true
});
mockModule('middleware/auth.js', {
    requireTenantOwner: (req, res, next) => next(),
    authenticateTenant: (req, res, next) => next(),
    getJwtSecret: () => 'test-secret'
});
mockModule('services/addonAccess.js', { hasAddon: async () => true });
mockModule('services/dialerQueueService.js', {
    enqueueCall: async () => ({ enqueued: true })
});
mockModule('services/paymentReminderService.js', {
    schedulePaymentReminders: async () => {}
});
mockModule('services/whatsapp/instanceOwnership.js', {
    verifyInstanceOwnership: async () => true
});

const dialerRouter = freshRequire('routes/saas/dialerRoutes.js');

function buildApp(tenantId) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { id: tenantId, role: 'OWNER' }; next(); });
    app.use('/dialer', dialerRouter);
    return app;
}

async function postJson(app, path, body) {
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        return { status: res.status, body: await res.json().catch(() => null) };
    } finally {
        server.close();
    }
}

test('dos tenants distintos cargando el MISMO teléfono no se pisan el lead entre sí', async () => {
    leadsTable.length = 0;

    const appA = buildApp('tenant_a');
    const appB = buildApp('tenant_b');
    const SAME_PHONE = '+5491112345678';
    const NORMALIZED_PHONE = SAME_PHONE.replace(/\D/g, ''); // la ruta normaliza con normalizePhone() antes de armar remote_jid

    const resA = await postJson(appA, '/dialer/campaigns/sales', {
        campaignId: 'camp_a',
        rows: [{ phone: SAME_PHONE, name: 'Lead de A', consentSource: 'web_form' }]
    });
    const resB = await postJson(appB, '/dialer/campaigns/sales', {
        campaignId: 'camp_b',
        rows: [{ phone: SAME_PHONE, name: 'Lead de B', consentSource: 'web_form' }]
    });

    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assert.equal(resA.body.enqueued, 1);
    assert.equal(resB.body.enqueued, 1);

    // Debe haber 2 leads reales, uno por tenant -- NO uno solo pisado.
    const rowsForThisPhone = leadsTable.filter((r) => r.remote_jid === `${NORMALIZED_PHONE}@dialer`);
    assert.equal(rowsForThisPhone.length, 2, 'cada tenant debe mantener su propio lead para el mismo teléfono');

    const leadA = rowsForThisPhone.find((r) => r.tenant_id === 'tenant_a');
    const leadB = rowsForThisPhone.find((r) => r.tenant_id === 'tenant_b');
    assert.ok(leadA, 'el lead de tenant_a debe seguir existiendo');
    assert.ok(leadB, 'el lead de tenant_b debe seguir existiendo');
    assert.equal(leadA.name, 'Lead de A');
    assert.equal(leadB.name, 'Lead de B');
});

test('el mismo tenant cargando el mismo teléfono dos veces actualiza el mismo lead (no duplica)', async () => {
    leadsTable.length = 0;

    const app = buildApp('tenant_a');
    const PHONE = '+5491199998888';
    const NORMALIZED_PHONE = PHONE.replace(/\D/g, '');

    await postJson(app, '/dialer/campaigns/sales', {
        campaignId: 'camp_1',
        rows: [{ phone: PHONE, name: 'Nombre viejo', consentSource: 'web_form' }]
    });
    await postJson(app, '/dialer/campaigns/sales', {
        campaignId: 'camp_2',
        rows: [{ phone: PHONE, name: 'Nombre actualizado', consentSource: 'call_center' }]
    });

    const rows = leadsTable.filter((r) => r.remote_jid === `${NORMALIZED_PHONE}@dialer` && r.tenant_id === 'tenant_a');
    assert.equal(rows.length, 1, 'debe seguir siendo un solo lead para el mismo tenant+teléfono');
    assert.equal(rows[0].name, 'Nombre actualizado');
});

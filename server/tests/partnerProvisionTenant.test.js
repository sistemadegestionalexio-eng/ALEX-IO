/**
 * tests/partnerProvisionTenant.test.js
 *
 * POST /api/partners/provision-tenant (3 dic 2026) -- aprovisionamiento
 * automático de tenant+bot para una plataforma externa (Opción B, primer
 * caso: VibeCloud). Cubre: rechazo sin token, rechazo con token incorrecto,
 * y el camino feliz devolviendo exactamente la forma {src, attrs} que
 * espera services/assistant_embed.py del lado de VibeCloud.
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

function fakeSupabaseAdmin({ createUserError = null } = {}) {
    return {
        auth: {
            admin: {
                createUser: async () => createUserError
                    ? { data: null, error: createUserError }
                    : { data: { user: { id: 'tenant-abc-123' } }, error: null }
            }
        },
        from: (table) => ({
            upsert: async () => ({ error: null }),
            insert: (payload) => {
                // whatsapp_sessions/partner_audit_logs se llaman con await directo;
                // bot_configs/bots con .insert(...) sin encadenar nada más acá.
                return Promise.resolve({ data: null, error: null });
            }
        })
    };
}

async function startApp(supabaseAdminMock, env = {}) {
    mockModule('services/supabaseClient.js', { supabase: null, supabaseAdmin: supabaseAdminMock, isSupabaseEnabled: true });
    const originalEnv = { ...process.env };
    // routes/partners.js instancia su propio createClient() a nivel de módulo
    // (línea 14, preexistente, ajeno a este endpoint) -- sin estas dos
    // variables tira "supabaseUrl is required" al requerir el archivo.
    Object.assign(process.env, {
        NODE_ENV: 'test',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'dummy-service-role-key',
        PARTNER_PROVISION_TOKEN: 'secret-123',
        PUBLIC_WIDGET_HOST: 'https://alexio.online',
        ...env
    });

    const partnersRouter = freshRequire('routes/partners.js');
    const app = express();
    app.use(express.json());
    app.use('/api/partners', partnersRouter);
    const server = app.listen(0);
    const { port } = server.address();
    return {
        port,
        close: () => { server.close(); process.env = originalEnv; }
    };
}

test('provision-tenant: sin header de token -- 401', async () => {
    const { port, close } = await startApp(fakeSupabaseAdmin());
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/provision-tenant`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ company_name: 'Tienda X', email: 'tienda@example.com' })
        });
        assert.equal(res.status, 401);
    } finally {
        close();
    }
});

test('provision-tenant: token incorrecto -- 401', async () => {
    const { port, close } = await startApp(fakeSupabaseAdmin());
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/provision-tenant`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-provision-token': 'token-equivocado' },
            body: JSON.stringify({ company_name: 'Tienda X', email: 'tienda@example.com' })
        });
        assert.equal(res.status, 401);
    } finally {
        close();
    }
});

test('provision-tenant: faltan company_name/email -- 400', async () => {
    const { port, close } = await startApp(fakeSupabaseAdmin());
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/provision-tenant`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-provision-token': 'secret-123' },
            body: JSON.stringify({ email: 'tienda@example.com' })
        });
        assert.equal(res.status, 400);
    } finally {
        close();
    }
});

test('provision-tenant: camino feliz -- 201 con {tenant_id, instance_id, embed:{src,attrs}}', async () => {
    const { port, close } = await startApp(fakeSupabaseAdmin());
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/provision-tenant`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-provision-token': 'secret-123' },
            body: JSON.stringify({ company_name: 'Tienda X', email: 'tienda@example.com', partner_slug: 'vibecloud', external_ref: 'vc-merchant-42' })
        });
        assert.equal(res.status, 201);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.tenant_id, 'tenant-abc-123');
        assert.ok(body.instance_id.startsWith('v5_'));
        assert.deepEqual(body.embed, {
            src: 'https://alexio.online/widget.js',
            attrs: { 'data-tenant': 'tenant-abc-123', 'data-instance': body.instance_id, 'data-api-url': 'https://whatsapp-fullstack-ylsx.onrender.com' }
        });
    } finally {
        close();
    }
});

test('provision-tenant: createUser falla -- 400 con el mensaje de Supabase Auth', async () => {
    const { port, close } = await startApp(fakeSupabaseAdmin({ createUserError: { message: 'email ya registrado' } }));
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/provision-tenant`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-provision-token': 'secret-123' },
            body: JSON.stringify({ company_name: 'Tienda X', email: 'tienda@example.com' })
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.equal(body.error, 'email ya registrado');
    } finally {
        close();
    }
});

test('provision-tenant: sin SUPABASE_SERVICE_ROLE_KEY configurada -- 503', async () => {
    mockModule('services/supabaseClient.js', { supabase: null, supabaseAdmin: null, isSupabaseEnabled: false });
    const originalEnv = { ...process.env };
    Object.assign(process.env, {
        NODE_ENV: 'test',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'dummy-service-role-key',
        PARTNER_PROVISION_TOKEN: 'secret-123'
    });
    const partnersRouter = freshRequire('routes/partners.js');
    const app = express();
    app.use(express.json());
    app.use('/api/partners', partnersRouter);
    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/provision-tenant`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-provision-token': 'secret-123' },
            body: JSON.stringify({ company_name: 'Tienda X', email: 'tienda@example.com' })
        });
        assert.equal(res.status, 503);
    } finally {
        server.close();
        process.env = originalEnv;
    }
});

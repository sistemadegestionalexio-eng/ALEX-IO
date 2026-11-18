/**
 * tests/auditLogErrorHandling.test.js — A19 (18 nov 2026).
 *
 * El peor lugar para que un .insert() de Supabase falle en silencio: logs
 * de auditoría. Las 4 funciones de abajo hacían `await db.from(...).insert(...)`
 * dentro de un try/catch cuyo catch nunca podía correr -- Supabase resuelve
 * {error}, no rechaza la promesa, ante un error de Postgrest. Un log de
 * auditoría que no registra hace creer que hay trazabilidad cuando no la
 * hay -- para SOC 2 es peor que no tenerlo (criterio explícito del dueño).
 *
 * Las 4 siguen sin tirar a propósito (ninguna debe bloquear la acción real
 * que ya pasó), pero ahora el error SÍ se detecta y se loguea con detalle
 * completo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
// Para paquetes de node_modules (no rutas relativas al server) -- require.resolve
// los busca por su propio nombre, no relativos a __dirname/server.
function mockPackage(packageName, exportsObj) {
    const full = require.resolve(packageName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const PG_ERROR = { message: 'permission denied for table admin_audit_logs', code: '42501', details: null, hint: null };

function captureConsole(method) {
    const calls = [];
    const original = console[method];
    console[method] = (...args) => calls.push(args);
    return { calls, restore: () => { console[method] = original; } };
}

test('_shared.js logAdminAction -- falla el insert: se detecta y se loguea con detalle real, no tira', async () => {
    mockModule('services/supabaseClient.js', {
        supabase: null,
        supabaseAdmin: {
            from: () => ({ insert: async () => ({ data: null, error: PG_ERROR }) })
        }
    });
    const { logAdminAction } = freshRequire('routes/superadmin/_shared.js');

    const cap = captureConsole('error');
    let threw = false;
    try {
        await logAdminAction({ tenant: { email: 'owner@test.com' } }, 'test_action', 'tenant-1', { foo: 'bar' });
    } catch (e) {
        threw = true;
    } finally {
        cap.restore();
    }

    assert.equal(threw, false, 'logAdminAction nunca debe tirar -- no debe bloquear la acción real de SuperAdmin');
    const logged = cap.calls.find(c => c[1] && c[1].code === PG_ERROR.code);
    assert.ok(logged, 'el error del insert debía loguearse con detalle real (antes desaparecía sin rastro)');
});

test('marketingAssetsRoutes.js logAdminAction (copia duplicada) -- mismo comportamiento', async () => {
    mockModule('services/supabaseClient.js', {
        supabase: null,
        supabaseAdmin: {
            from: (table) => {
                if (table === 'admin_audit_logs') {
                    return { insert: async () => ({ data: null, error: PG_ERROR }) };
                }
                // marketing_assets: el resto del flujo (upload real) debe
                // salir bien para LLEGAR a logAdminAction -- solo el audit
                // log falla, que es lo que este test verifica.
                return {
                    insert: () => ({
                        select: () => ({
                            single: async () => ({ data: { id: 'asset-1' }, error: null })
                        })
                    })
                };
            },
            storage: {
                createBucket: async () => ({}),
                from: () => ({
                    upload: async () => ({ error: null }),
                    getPublicUrl: () => ({ data: { publicUrl: 'https://example.test/media/x.png' } })
                })
            }
        }
    });
    const marketingRoutes = freshRequire('routes/admin/marketingAssetsRoutes.js');
    // logAdminAction no se exporta desde este router (es interno al
    // archivo) -- se accede a través de POST / (create_marketing_asset la
    // llama), que es la única vía real de probarlo sin reexportarla solo
    // para el test.
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.tenant = { email: 'owner@test.com' }; next(); });
    app.use('/', marketingRoutes);

    const server = app.listen(0);
    const { port } = server.address();
    try {
        const cap = captureConsole('error');
        const REAL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
        const form = new FormData();
        form.append('title', 'Oferta de prueba');
        form.append('captionTemplate', 'Texto de prueba {{link}}');
        form.append('image', new Blob([Buffer.from(REAL_PNG_BASE64, 'base64')], { type: 'image/png' }), 'oferta.png');

        try {
            await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: form });
        } finally {
            cap.restore();
        }

        const logged = cap.calls.find(c => c[0] === '[AdminRoutes] Audit log failed:' && c[1] && c[1].code === PG_ERROR.code);
        assert.ok(logged, 'el error del insert de auditoría debía loguearse con detalle real');
    } finally {
        server.close();
    }
});

test('agentActionLog.js logAgentAction -- falla el insert: se detecta y se loguea, no tira', async () => {
    mockModule('services/supabaseClient.js', {
        supabase: null,
        supabaseAdmin: {
            from: () => ({ insert: async () => ({ data: null, error: PG_ERROR }) })
        }
    });
    const { logAgentAction } = freshRequire('utils/agentActionLog.js');

    const cap = captureConsole('warn');
    let threw = false;
    try {
        await logAgentAction({ tenantId: 'tenant-1', agentName: 'dialer', actionType: 'test', summary: 'test' });
    } catch (e) {
        threw = true;
    } finally {
        cap.restore();
    }

    assert.equal(threw, false, 'logAgentAction nunca debe tirar -- no debe bloquear el flujo real del agente');
    const logged = cap.calls.find(c => c[1] && c[1].code === PG_ERROR.code);
    assert.ok(logged, 'el error del insert en agent_action_log debía loguearse con detalle real -- este es el audit trail que un TENANT ve');
});

test('tenantIsolation.js notifyError -- falla el insert: se detecta y se loguea, no tira', async () => {
    const fakeClient = {
        from: () => ({ insert: async () => ({ data: null, error: PG_ERROR }) })
    };
    mockPackage('@supabase/supabase-js', { createClient: () => fakeClient });
    // tenantIsolation.js exporta un singleton ya instanciado, no la clase.
    const manager = freshRequire('utils/tenantIsolation.js');

    const cap = captureConsole('error');
    let threw = false;
    try {
        await manager.notifyError('tenant-1', new Error('bot crash de prueba'), true);
    } catch (e) {
        threw = true;
    } finally {
        cap.restore();
    }

    assert.equal(threw, false, 'notifyError nunca debe tirar -- es best-effort, no debe afectar la recuperación real del bot');
    const logged = cap.calls.find(c => c[1] && c[1].code === PG_ERROR.code);
    assert.ok(logged, 'el error del insert en bot_error_logs debía loguearse con detalle real -- es la vía por la que SuperAdmin se entera de errores reales de tenant');
});

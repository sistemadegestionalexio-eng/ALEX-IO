/**
 * tests/commissionEngineErrorHandling.test.js — A18, tanda 1 (18 nov 2026).
 *
 * logAudit() (services/commissionEngine.js) -- el único insert sin
 * chequear `error` en todo el archivo (el resto ya lo hacía). Se llama
 * desde generateCommission/reverseCommission/handleChurn, cada uno con
 * su propio try/catch que ya loguea el objeto `err` completo -- alcanza
 * con que logAudit tire el error real en vez de tragarlo.
 *
 * Se prueba vía handleChurn() (el camino más corto que llega a logAudit).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const PG_ERROR = { message: 'permission denied for table', code: '42501', details: null, hint: null };

function captureConsoleError() {
    const calls = [];
    const original = console.error;
    console.error = (label, detail) => calls.push({ label, detail });
    return { calls, restore: () => { console.error = original; } };
}

test('handleChurn -- falla el insert de logAudit (partner_audit_logs): el error real se loguea, no desaparece', async () => {
    const client = {
        from(table) {
            return {
                update: (row) => ({
                    eq: async () => ({ data: null, error: null }) // referrals.update (churned) -- ok
                }),
                select: () => ({
                    eq: () => ({
                        single: async () => ({ data: { partner_id: 'partner-1' }, error: null }) // referrals.select
                    })
                }),
                insert: async (row) => ({ data: null, error: table === 'partner_audit_logs' ? PG_ERROR : null })
            };
        }
    };
    mockPackage('@supabase/supabase-js', { createClient: () => client });
    const { handleChurn } = freshRequire('services/commissionEngine.js');

    const cap = captureConsoleError();
    try {
        await handleChurn({ tenantId: 'tenant-1', subscriptionId: 'sub-1' });
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error de logAudit debía llegar al catch de handleChurn con el detalle real (antes desaparecía en silencio)');
});

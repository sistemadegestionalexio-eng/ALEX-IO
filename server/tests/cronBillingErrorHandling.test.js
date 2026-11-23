/**
 * tests/cronBillingErrorHandling.test.js — A18, tanda 1 (18 nov 2026).
 *
 * runMonthlyResetJob() (services/cron-billing.js) tenía un update sin
 * chequear `error`: el reset de whatsapp_official_messages_used para
 * tenants FREE. El reset de los tenants NO-FREE (mismo job, unas líneas
 * arriba) sí lo chequeaba -- inconsistencia puntual, no todo el archivo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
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

test('runMonthlyResetJob -- falla el reset de whatsapp_official_messages_used para tenants FREE: se loguea con detalle real (antes desaparecía)', async () => {
    const client = {
        from(table) {
            function makeChain() {
                const filters = [];
                const resolve = () => {
                    // El reset de no-FREE (plan != 'FREE', vía .neq()) sale
                    // bien; el de FREE (vía .eq('plan','FREE'), sin .select()
                    // después -- igual que el código real) falla.
                    const isFreeReset = filters.some(([op, col, val]) => op === 'eq' && col === 'plan' && val === 'FREE');
                    if (isFreeReset) return { data: null, error: PG_ERROR };
                    return { data: [], error: null };
                };
                const chain = {
                    eq(col, val) { filters.push(['eq', col, val]); return chain; },
                    neq(col, val) { filters.push(['neq', col, val]); return chain; },
                    select: () => Promise.resolve(resolve()),
                    then: (onRes, onRej) => Promise.resolve(resolve()).then(onRes, onRej)
                };
                return chain;
            }
            return { update: () => makeChain() };
        }
    };
    mockPackage('@supabase/supabase-js', { createClient: () => client });
    mockModule('services/redisService.js', { redis: null });
    const { runMonthlyResetJob } = freshRequire('services/cron-billing.js');

    const cap = captureConsoleError();
    try {
        await runMonthlyResetJob();
    } finally {
        cap.restore();
    }

    const logged = cap.calls.find(c => c.detail && c.detail.code === PG_ERROR.code);
    assert.ok(logged, 'el error del reset de FREE debía loguearse con detalle real (message/code/details/hint)');
});

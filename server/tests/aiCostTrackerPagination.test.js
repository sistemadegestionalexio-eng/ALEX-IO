/**
 * tests/aiCostTrackerPagination.test.js — auditoría 43277ea, bug #5
 * (opcional, no es seguridad).
 *
 * getTenantUsageByOrgRef() (GET /api/engine/usage de la API motor) hacía
 * un select sin paginar sobre ai_usage_logs -- Supabase corta la
 * respuesta en 1000 filas, así que con más de 1000 filas reales en el
 * rango de fechas, los totales salían MENORES al gasto real sin ningún
 * aviso. El fix pagina con .range() hasta agotar los resultados.
 *
 * El mock de abajo simula de verdad el límite de 1000 filas por página de
 * Supabase (recorta cualquier .range() a un máximo de 1000 resultados),
 * para que este test falle si alguien vuelve a quitar la paginación.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

const SUPABASE_PAGE_LIMIT = 1000;
const TOTAL_ROWS = 1050; // más de una página -- la razón real del bug

function buildRows(n) {
    const rows = [];
    for (let i = 0; i < n; i++) {
        rows.push({
            org_ref: i % 2 === 0 ? 'puentes_globales' : 'otra_org',
            tokens_in: 10,
            tokens_out: 5,
            total_tokens: 15,
            cost_usd: 0.001,
            created_at: new Date().toISOString()
        });
    }
    return rows;
}

const allRows = buildRows(TOTAL_ROWS);

function makeQuery() {
    const ctx = { from: 0, to: SUPABASE_PAGE_LIMIT - 1 };
    const q = {
        select() { return q; },
        eq() { return q; },
        gte() { return q; },
        lte() { return q; },
        range(from, to) {
            ctx.from = from;
            ctx.to = to;
            // Fiel al comportamiento real de Supabase: nunca devuelve más
            // de SUPABASE_PAGE_LIMIT filas por página, sin importar el
            // ancho del rango pedido.
            const cappedTo = Math.min(to, from + SUPABASE_PAGE_LIMIT - 1);
            const page = allRows.slice(from, cappedTo + 1);
            return Promise.resolve({ data: page, error: null });
        }
    };
    return q;
}

mockModule('services/supabaseClient.js', {
    supabase: { from: () => makeQuery() }
});

const { getTenantUsageByOrgRef } = freshRequire('services/aiCostTracker.js');

test('getTenantUsageByOrgRef pagina más allá del límite de 1000 filas de Supabase -- totales completos, no truncados', async () => {
    const result = await getTenantUsageByOrgRef('tenant_test', {
        since: new Date('2026-01-01'),
        until: new Date('2026-12-31')
    });

    assert.equal(result.total_messages, TOTAL_ROWS, 'total_messages no debe quedar truncado en 1000');
    // 1050 filas * 0.001 USD c/u = 1.05, redondeado a 6 decimales
    assert.equal(result.total_cost_usd, 1.05);
    assert.equal(result.total_tokens, TOTAL_ROWS * 15);

    const puentesGlobales = result.by_org_ref['puentes_globales'];
    const otraOrg = result.by_org_ref['otra_org'];
    assert.equal(puentesGlobales.messages + otraOrg.messages, TOTAL_ROWS);
});

test('getTenantUsageByOrgRef con menos de 1000 filas no pagina de más ni rompe nada', async () => {
    const SMALL_TOTAL = 5;
    mockModule('services/supabaseClient.js', {
        supabase: {
            from: () => {
                const smallRows = buildRows(SMALL_TOTAL);
                const q = {
                    select() { return q; }, eq() { return q; }, gte() { return q; }, lte() { return q; },
                    range(from, to) {
                        return Promise.resolve({ data: smallRows.slice(from, to + 1), error: null });
                    }
                };
                return q;
            }
        }
    });
    const { getTenantUsageByOrgRef: fn } = freshRequire('services/aiCostTracker.js');

    const result = await fn('tenant_small');
    assert.equal(result.total_messages, SMALL_TOTAL);
});

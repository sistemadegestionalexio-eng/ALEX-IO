/**
 * tests/billing-signature-security.test.js
 *
 * Verifica el fix de seguridad del 17 oct 2026 (ver CLAUDE.md):
 *   Hallazgo 1 — el cupón se consumía al CREAR el checkout, no al
 *     confirmarse el pago, y el update era una lectura-modificación-
 *     escritura no atómica. Ahora el consumo real pasa por la RPC
 *     consume_discount_code() (server/sql/64_ATOMIC_COUPON_CONSUME.sql),
 *     llamada SOLO desde los webhooks de pago confirmado, idempotente
 *     por payment_ref.
 *   Hallazgo 2 — comparaciones de firma con `!==` (no constant-time) en
 *     AstroPay/MercadoPago/Binance, y la firma de MercadoPago no cubría
 *     el ID realmente procesado (query vs body).
 *
 * Corre offline: @supabase/supabase-js, services/supabaseClient.js,
 * services/commissionEngine.js y axios se mockean vía require.cache
 * ANTES de requerir los routers reales. Los servidores de prueba
 * replican el mismo express.json({verify}) global de index.js para que
 * req.rawBody exista igual que en producción.
 *
 * Fuera de alcance de este archivo (honesto, no simulado): el caso de
 * "5 llamadas concurrentes a consume_discount_code con max_uses=1 ->
 * exactamente 1 devuelve true" depende de locking real a nivel de fila
 * de Postgres -- no hay una base de datos real disponible en este
 * entorno de test. Esa prueba requiere corrchar la migración 64 contra
 * una base local/de staging real (nunca producción) y disparar 5
 * llamadas reales en paralelo a la RPC.
 */
'use strict';

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const { safeCompareHex, isTimestampFresh } = require('../utils/safeCompare');

// ── Estado compartido de los mocks ────────────────────────────────────────
const state = {
    couponRow: null,
    discountCodeMutations: [], // cualquier update/rpc que toque discount_codes/consume_discount_code
    rpcCalls: [],               // todas las llamadas a supabase.rpc(...)
    paymentsRows: [],           // filas ya "existentes" en `payments` (idempotencia)
    paymentsInserts: [],
    usersUpdates: [],
    fetchCalls: [],
    fetchResponse: null,        // próxima respuesta que devuelve el fetch mockeado
};

function resetState() {
    state.couponRow = null;
    state.discountCodeMutations = [];
    state.rpcCalls = [];
    state.paymentsRows = [];
    state.paymentsInserts = [];
    state.usersUpdates = [];
    state.fetchCalls = [];
    state.fetchResponse = null;
}

// ── Mock de un cliente de Supabase (compartido por @supabase/supabase-js
//    y por services/supabaseClient.js) ─────────────────────────────────────
function makeBuilder(table) {
    const ctx = { table, op: 'select', filters: [] };
    const exec = () => {
        if (table === 'discount_codes') {
            if (ctx.op === 'update') {
                state.discountCodeMutations.push({ type: 'update', filters: ctx.filters });
                return { data: null, error: null };
            }
            return { data: state.couponRow, error: null };
        }
        if (table === 'payments') {
            if (ctx.op === 'insert') {
                state.paymentsInserts.push(ctx.insertRows);
                return { data: null, error: null };
            }
            const provider = ctx.filters.find(f => f[0] === 'provider')?.[1];
            const providerPaymentId = ctx.filters.find(f => f[0] === 'provider_payment_id')?.[1];
            const match = state.paymentsRows.find(
                p => p.provider === provider && p.provider_payment_id === providerPaymentId
            );
            return { data: match || null, error: null };
        }
        if (table === 'users') {
            if (ctx.op === 'update') {
                state.usersUpdates.push({ row: ctx.updateRow, filters: ctx.filters });
                return { data: null, error: null };
            }
            return { data: null, error: null };
        }
        return { data: null, error: null };
    };
    const b = {
        select() { return b; },
        eq(k, v) { ctx.filters.push([k, v]); return b; },
        update(row) { ctx.op = 'update'; ctx.updateRow = row; return b; },
        insert(rows) { ctx.op = 'insert'; ctx.insertRows = rows; return b; },
        upsert(row) { ctx.op = 'upsert'; ctx.updateRow = row; return b; },
        single() { return Promise.resolve(exec()); },
        maybeSingle() { return Promise.resolve(exec()); },
        then(onF, onR) { return Promise.resolve(exec()).then(onF, onR); }
    };
    return b;
}

const mockSupabaseClient = {
    from: makeBuilder,
    rpc: async (fnName, params) => {
        state.rpcCalls.push({ fnName, params });
        if (fnName === 'consume_discount_code') {
            state.discountCodeMutations.push({ type: 'rpc', params });
            return { data: true, error: null };
        }
        return { data: null, error: null };
    }
};

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

// ── Instalar mocks ANTES de requerir los routers reales ───────────────────
mockPackage('@supabase/supabase-js', { createClient: () => mockSupabaseClient });
mockModule('services/supabaseClient.js', {
    supabase: mockSupabaseClient,
    supabaseAdmin: mockSupabaseClient,
    isSupabaseEnabled: true
});
mockModule('services/commissionEngine.js', {
    markReferralConverted: async () => {},
    generateCommission: async () => {},
    handleChurn: async () => {},
    reverseCommission: async () => {}
});

const axiosPath = require.resolve('axios');
require.cache[axiosPath] = {
    id: axiosPath, filename: axiosPath, loaded: true,
    exports: {
        get: async (url) => {
            state.fetchCalls.push({ method: 'axios.get', url });
            return state.fetchResponse || { data: {} };
        }
    }
};

// ── Env vars reales que leen estos módulos al cargar/al procesar ─────────
process.env.ASTROPAY_CLIENT_SECRET      = 'astropay-secret-test';
process.env.MERCADOPAGO_ACCESS_TOKEN    = 'mp-access-token-test';
process.env.MERCADOPAGO_WEBHOOK_SECRET  = 'mp-webhook-secret-test';
process.env.BINANCE_API_KEY             = 'binance-key-test';
process.env.BINANCE_API_SECRET          = 'binance-secret-test';

const billingPortalRouter  = require('../routes/billing-portal.js');
const webhooksBillingRouter = require('../routes/webhooks-billing.js');
const mercadopagoWebhookRouter = require('../routes/mercadopagoWebhook.js');

// ── global.fetch mockeado (usado por webhooks-billing.js's MP webhook y
//    por billing-portal.js's providers) ───────────────────────────────────
// OJO: este mock solo intercepta llamadas salientes a la API real de
// MercadoPago -- cualquier otro uso de fetch (incluidas las requests que
// los propios tests hacen contra el servidor local de prueba) sigue
// yendo por el fetch real, sin esto las requests de los tests nunca
// llegarían al servidor y siempre devolverían la respuesta mockeada.
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
    const urlStr = String(url);
    if (!urlStr.includes('api.mercadopago.com')) {
        return realFetch(url, opts);
    }
    state.fetchCalls.push({ method: 'fetch', url, opts });
    const body = state.fetchResponse || {};
    return {
        ok: true,
        status: 200,
        json: async () => body,
    };
};

function buildApp(router, mountPath, injectTenant) {
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
    if (injectTenant) {
        app.use((req, res, next) => { req.tenant = injectTenant; next(); });
    }
    app.use(mountPath, router);
    return app;
}

async function withServer(router, mountPath, injectTenant, fn) {
    const app = buildApp(router, mountPath, injectTenant);
    const server = await new Promise((resolve) => {
        const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://localhost:${server.address().port}`;
    try {
        await fn(baseUrl);
    } finally {
        server.closeAllConnections?.();
        server.close();
    }
}

beforeEach(resetState);
after(() => { global.fetch = realFetch; });

// ─────────────────────────────────────────────────────────────────────────
describe('safeCompareHex / isTimestampFresh — unidades', () => {
    test('safeCompareHex acepta hex igual, rechaza distinto/corto/no-hex/vacío', () => {
        const a = crypto.randomBytes(16).toString('hex');
        const b = crypto.randomBytes(16).toString('hex');
        assert.equal(safeCompareHex(a, a), true);
        assert.equal(safeCompareHex(a, b), false);
        assert.equal(safeCompareHex(a, a.slice(0, -2)), false, 'largo distinto debe rechazar');
        assert.equal(safeCompareHex('zz' + a.slice(2), a), false, 'hex inválido debe rechazar sin tirar excepción');
        assert.equal(safeCompareHex('', a), false);
        assert.equal(safeCompareHex(a, ''), false);
        assert.equal(safeCompareHex(null, a), false);
        assert.equal(safeCompareHex(a, undefined), false);
    });

    test('isTimestampFresh acepta ms y segundos recientes, rechaza viejos/invalidos', () => {
        const nowMs = Date.now();
        const nowSec = Math.floor(nowMs / 1000);
        assert.equal(isTimestampFresh(nowMs), true, 'ms reciente');
        assert.equal(isTimestampFresh(nowSec), true, 'segundos recientes (autodetectado por magnitud)');
        assert.equal(isTimestampFresh(nowMs - 10 * 60 * 1000), false, '10 min viejo en ms debe rechazar');
        assert.equal(isTimestampFresh(nowSec - 10 * 60), false, '10 min viejo en segundos debe rechazar');
        assert.equal(isTimestampFresh('no-numero'), false);
        assert.equal(isTimestampFresh(-5), false);
    });
});

// ─────────────────────────────────────────────────────────────────────────
describe('billing-portal.js — POST /create-checkout', () => {
    test('un TEAM_MEMBER no puede iniciar un checkout -> 403, sin tocar discount_codes', async () => {
        await withServer(billingPortalRouter, '/api/billing', { id: 'tenant-1', isTeamMember: true }, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/billing/create-checkout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ plan: 'pro', provider: 'astropay', couponCode: 'PARTNER10' }),
            });
            assert.equal(res.status, 403);
            const body = await res.json();
            assert.equal(body.code, 'OWNER_ONLY');
            assert.equal(state.discountCodeMutations.length, 0);
        });
    });

    test('create-checkout con cupón real NO consume uses_count (solo se lee, nunca se escribe acá)', async () => {
        state.couponRow = {
            id: 'coupon-1', code: 'PARTNER10', active: true,
            max_uses: 1, uses_count: 0, valid_until: null,
            discount_type: 'percent', discount_value: 10,
        };
        await withServer(billingPortalRouter, '/api/billing', { id: 'tenant-1', isTeamMember: false }, async (baseUrl) => {
            // AstroPay sin credenciales configuradas -> 503 ANTES de pegarle a
            // la API real, pero el chequeo/aplicación del cupón ya corrió.
            const res = await fetch(`${baseUrl}/api/billing/create-checkout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ plan: 'pro', provider: 'astropay', couponCode: 'PARTNER10' }),
            });
            assert.equal(res.status, 503, 'AstroPay no configurado en este entorno de prueba');
            assert.equal(
                state.discountCodeMutations.filter(m => m.type === 'update').length, 0,
                'create-checkout nunca debe hacer un UPDATE directo sobre discount_codes'
            );
            assert.equal(
                state.rpcCalls.filter(c => c.fnName === 'consume_discount_code').length, 0,
                'create-checkout nunca debe llamar a la RPC de consumo -- eso pasa solo en el webhook'
            );
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────
describe('webhooks-billing.js — AstroPay (HMAC sha256, safeCompareHex)', () => {
    const SECRET = 'astropay-secret-test';
    function sign(rawBody, secret = SECRET) {
        return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    }

    test('sin header de firma -> 401, no se activa nada', async () => {
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/astropay/webhook`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ merchant_invoice_id: 'inv-1', status: 'APPROVED', metadata: { tenant_id: 't1', plan: 'pro' } }),
            });
            assert.equal(res.status, 401);
            assert.equal(state.usersUpdates.length, 0);
        });
    });

    test('firma no-hex / largo incorrecto -> 401, sin excepción', async () => {
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const body = JSON.stringify({ merchant_invoice_id: 'inv-1', status: 'APPROVED', metadata: { tenant_id: 't1', plan: 'pro' } });
            const res = await fetch(`${baseUrl}/api/payments/astropay/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-astropay-signature': 'zz-no-es-hex-zz' },
                body,
            });
            assert.equal(res.status, 401);
            assert.equal(state.usersUpdates.length, 0);
        });
    });

    test('firma válida + status APPROVED -> activa el plan (sin cupón, exención explícita)', async () => {
        const body = JSON.stringify({ merchant_invoice_id: 'inv-real-1', status: 'APPROVED', metadata: { tenant_id: 'tenant-ap', plan: 'pro' } });
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/astropay/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-astropay-signature': sign(body) },
                body,
            });
            assert.equal(res.status, 200);
            assert.equal(state.usersUpdates.length, 1);
            assert.equal(state.usersUpdates[0].filters[0][1], 'tenant-ap');
            assert.equal(
                state.rpcCalls.filter(c => c.fnName === 'consume_discount_code').length, 0,
                'AstroPay no pasa coupon_id -- nunca debe llamar a la RPC'
            );
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────
describe('webhooks-billing.js — MercadoPago (secreto correcto, dataId query vs body, ts, consumo de cupón)', () => {
    const MP_SECRET = 'mp-webhook-secret-test';
    function mpSignature({ dataId, ts, requestId = 'req-1' }) {
        const toSign = `id:${dataId};request-id:${requestId};ts:${ts};`;
        const v1 = crypto.createHmac('sha256', MP_SECRET).update(toSign).digest('hex');
        return { header: `ts=${ts},v1=${v1}`, requestId };
    }

    test('header x-signature mal formado (sin ts/v1) -> 401', async () => {
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/mercadopago/webhook?data.id=123&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': 'formato-invalido' },
                body: JSON.stringify({ type: 'payment', data: { id: '123' } }),
            });
            assert.equal(res.status, 401);
        });
    });

    test('ts de 10 minutos atrás -> 401 (replay)', async () => {
        const dataId = '555';
        const staleTs = String(Math.floor(Date.now() / 1000) - 10 * 60);
        const { header, requestId } = mpSignature({ dataId, ts: staleTs });
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/mercadopago/webhook?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': header, 'x-request-id': requestId },
                body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
            });
            assert.equal(res.status, 401);
            assert.equal(state.fetchCalls.length, 0, 'no debe ni consultar la API de MP con un timestamp vencido');
        });
    });

    test('data.id del body distinto al de la query firmada -> 401', async () => {
        const dataId = '777';
        const ts = String(Date.now());
        const { header, requestId } = mpSignature({ dataId, ts });
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/mercadopago/webhook?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': header, 'x-request-id': requestId },
                // body dice un ID DISTINTO al firmado en la query
                body: JSON.stringify({ type: 'payment', data: { id: '999-otro-id' } }),
            });
            assert.equal(res.status, 401);
            assert.equal(state.fetchCalls.length, 0);
        });
    });

    test('firma válida + pago aprobado con cupón -> activa el plan y consume el cupón UNA vez; reenviar el mismo webhook no lo consume de nuevo', async () => {
        const dataId = 'pay-888';
        const ts = String(Date.now());
        const { header, requestId } = mpSignature({ dataId, ts });
        state.fetchResponse = {
            status: 'approved',
            metadata: { user_id: 'tenant-mp', plan: 'pro', coupon_id: 'coupon-xyz', coupon_amount_saved: 14.7 },
        };

        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const req1 = await fetch(`${baseUrl}/api/payments/mercadopago/webhook?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': header, 'x-request-id': requestId },
                body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
            });
            assert.equal(req1.status, 200);
            assert.equal(state.usersUpdates.length, 1, 'el plan debe activarse una vez');

            const couponCalls = () => state.rpcCalls.filter(c => c.fnName === 'consume_discount_code');
            assert.equal(couponCalls().length, 1, 'el cupón debe consumirse exactamente una vez');
            assert.equal(couponCalls()[0].params.p_code_id, 'coupon-xyz');
            assert.equal(couponCalls()[0].params.p_payment_ref, dataId);
            assert.equal(couponCalls()[0].params.p_amount_saved, 14.7);

            // Simula que `payments` ya tiene esa transacción -- lo que
            // activatePlan() encuentra en el reintento real del proveedor.
            state.paymentsRows.push({ provider: 'mercadopago', provider_payment_id: dataId });

            const req2 = await fetch(`${baseUrl}/api/payments/mercadopago/webhook?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': header, 'x-request-id': requestId },
                body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
            });
            assert.equal(req2.status, 200);
            assert.equal(state.usersUpdates.length, 1, 'reenviar el mismo webhook no debe reactivar el plan de nuevo');
            assert.equal(couponCalls().length, 1, 'reenviar el mismo webhook NO debe volver a consumir el cupón');
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────
describe('webhooks-billing.js — Binance (safeCompareHex + timestamp)', () => {
    const SECRET = 'binance-secret-test';
    function sign({ timestamp, nonce, rawBody }) {
        return crypto.createHmac('sha512', SECRET).update(`${timestamp}\n${nonce}\n${rawBody}\n`).digest('hex');
    }

    test('faltan headers de firma -> 401', async () => {
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/binance/webhook`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ bizType: 'PAY', bizStatus: 'PAY_SUCCESS' }),
            });
            assert.equal(res.status, 401);
        });
    });

    test('timestamp viejo -> 401 (replay), sin llegar a comparar la firma', async () => {
        const body = JSON.stringify({ bizType: 'PAY', bizStatus: 'PAY_SUCCESS', data: '{}' });
        const staleTimestamp = String(Date.now() - 10 * 60 * 1000);
        const nonce = 'nonce-1';
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/binance/webhook`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'binancepay-timestamp': staleTimestamp,
                    'binancepay-nonce': nonce,
                    'binancepay-signature': sign({ timestamp: staleTimestamp, nonce, rawBody: body }),
                },
                body,
            });
            assert.equal(res.status, 401);
            assert.equal(state.usersUpdates.length, 0);
        });
    });

    test('firma válida y reciente + PAY_SUCCESS -> activa el plan (sin cupón, exención explícita)', async () => {
        const tradeNo = 'ALEXIO_tenantbi_pro_123';
        const data = JSON.stringify({ merchantTradeNo: tradeNo });
        const body = JSON.stringify({ bizType: 'PAY', bizStatus: 'PAY_SUCCESS', bizId: 'biz-1', data });
        const timestamp = String(Date.now());
        const nonce = 'nonce-2';
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/binance/webhook`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'binancepay-timestamp': timestamp,
                    'binancepay-nonce': nonce,
                    'binancepay-signature': sign({ timestamp, nonce, rawBody: body }),
                },
                body,
            });
            assert.equal(res.status, 200);
            assert.equal(
                state.rpcCalls.filter(c => c.fnName === 'consume_discount_code').length, 0,
                'Binance no pasa coupon_id -- nunca debe llamar a la RPC'
            );
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────
describe('webhooks-billing.js — dLocal (HMAC sha256, safeCompareHex)', () => {
    const LOGIN      = 'dlocal-login-test';
    const TRANS_KEY  = 'dlocal-trans-key-test';
    const SECRET     = 'dlocal-secret-test';

    function sign(rawBody, xDate, { login = LOGIN, secret = SECRET } = {}) {
        const hex = crypto.createHmac('sha256', secret).update(`${login}${xDate}${rawBody}`, 'utf-8').digest('hex');
        return `V2-HMAC-SHA256, Signature: ${hex}`;
    }

    test('sin credenciales de dLocal configuradas -> 503', async () => {
        delete process.env.DLOCAL_LOGIN;
        delete process.env.DLOCAL_TRANS_KEY;
        delete process.env.DLOCAL_SECRET_KEY;
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/dlocal/webhook`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: 'pay-1', status: 'PAID', order_id: 'ALEXIO_tenant-dl-1_pro_123' }),
            });
            assert.equal(res.status, 503);
        });
    });

    test('firma inválida -> 401, no se activa nada', async () => {
        process.env.DLOCAL_LOGIN = LOGIN;
        process.env.DLOCAL_TRANS_KEY = TRANS_KEY;
        process.env.DLOCAL_SECRET_KEY = SECRET;
        const xDate = new Date().toISOString();
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/dlocal/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'V2-HMAC-SHA256, Signature: ' + 'ab'.repeat(32), 'X-Date': xDate },
                body: JSON.stringify({ id: 'pay-2', status: 'PAID', order_id: 'ALEXIO_tenant-dl-1_pro_123' }),
            });
            assert.equal(res.status, 401);
            assert.equal(state.usersUpdates.length, 0);
        });
    });

    test('firma válida + status PAID -> activa el plan', async () => {
        process.env.DLOCAL_LOGIN = LOGIN;
        process.env.DLOCAL_TRANS_KEY = TRANS_KEY;
        process.env.DLOCAL_SECRET_KEY = SECRET;
        const xDate = new Date().toISOString();
        const body  = JSON.stringify({ id: 'pay-real-1', status: 'PAID', order_id: 'ALEXIO_tenant-dl-1_pro_123456' });
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/dlocal/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': sign(body, xDate), 'X-Date': xDate },
                body,
            });
            assert.equal(res.status, 200);
            assert.equal(state.usersUpdates.length, 1);
            assert.equal(state.usersUpdates[0].filters[0][1], 'tenant-dl-1');
        });
    });

    test('status distinto de PAID -> responde 200 pero no activa el plan', async () => {
        process.env.DLOCAL_LOGIN = LOGIN;
        process.env.DLOCAL_TRANS_KEY = TRANS_KEY;
        process.env.DLOCAL_SECRET_KEY = SECRET;
        const xDate = new Date().toISOString();
        const body  = JSON.stringify({ id: 'pay-pending-1', status: 'PENDING', order_id: 'ALEXIO_tenant-dl-2_starter_999' });
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/payments/dlocal/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': sign(body, xDate), 'X-Date': xDate },
                body,
            });
            assert.equal(res.status, 200);
            assert.equal(state.usersUpdates.length, 0);
        });
    });

    test('reenviar el mismo webhook (mismo payment id) no reactiva el plan', async () => {
        process.env.DLOCAL_LOGIN = LOGIN;
        process.env.DLOCAL_TRANS_KEY = TRANS_KEY;
        process.env.DLOCAL_SECRET_KEY = SECRET;
        const xDate = new Date().toISOString();
        const body  = JSON.stringify({ id: 'pay-dup-1', status: 'PAID', order_id: 'ALEXIO_tenant-dl-3_pro_1' });
        await withServer(webhooksBillingRouter, '/api/payments', null, async (baseUrl) => {
            await fetch(`${baseUrl}/api/payments/dlocal/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': sign(body, xDate), 'X-Date': xDate },
                body,
            });
            assert.equal(state.usersUpdates.length, 1);
            state.paymentsRows.push({ provider: 'dlocal', provider_payment_id: 'pay-dup-1' });

            await fetch(`${baseUrl}/api/payments/dlocal/webhook`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': sign(body, xDate), 'X-Date': xDate },
                body,
            });
            assert.equal(state.usersUpdates.length, 1, 'no debe reactivar el plan dos veces');
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────
describe('mercadopagoWebhook.js — segunda URL real de MP (firma + ts + cupón)', () => {
    const MP_SECRET = 'mp-webhook-secret-test';
    function mpSignature({ dataId, ts, requestId = 'req-x' }) {
        const toSign = `id:${dataId};request-id:${requestId};ts:${ts};`;
        const v1 = crypto.createHmac('sha256', MP_SECRET).update(toSign).digest('hex');
        return { header: `ts=${ts},v1=${v1}`, requestId };
    }

    test('firma inválida -> no procesa el pago (ack 200 pero sin side-effects)', async () => {
        const dataId = 'pay-bad-sig';
        const ts = String(Date.now());
        await withServer(mercadopagoWebhookRouter, '/api/webhooks/mercadopago', null, async (baseUrl) => {
            const res = await fetch(`${baseUrl}/api/webhooks/mercadopago?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': `ts=${ts},v1=firma-incorrecta`, 'x-request-id': 'req-x' },
                body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
            });
            assert.equal(res.status, 200, 'MP exige ack rápido -- pero sin procesar nada adentro');
            await new Promise(r => setTimeout(r, 150));
            assert.equal(state.fetchCalls.length, 0);
        });
    });

    test('ts viejo -> rechazado, no llega a procesar el pago', async () => {
        const dataId = 'pay-stale';
        const staleTs = String(Date.now() - 10 * 60 * 1000);
        const { header, requestId } = mpSignature({ dataId, ts: staleTs });
        await withServer(mercadopagoWebhookRouter, '/api/webhooks/mercadopago', null, async (baseUrl) => {
            await fetch(`${baseUrl}/api/webhooks/mercadopago?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': header, 'x-request-id': requestId },
                body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
            });
            await new Promise(r => setTimeout(r, 150));
            assert.equal(state.fetchCalls.length, 0);
        });
    });

    test('firma válida + ts fresco + pago aprobado con cupón -> procesa el pago y consume el cupón', async () => {
        const dataId = 'pay-good-' + Date.now();
        const ts = String(Date.now());
        const { header, requestId } = mpSignature({ dataId, ts });
        state.fetchResponse = {
            data: {
                status: 'approved',
                transaction_amount: 147,
                metadata: {
                    tenant_id: 'tenant-mp2', user_id: 'tenant-mp2', plan: 'pro', type: 'subscription',
                    coupon_id: 'coupon-abc', coupon_amount_saved: 10,
                },
            },
        };
        await withServer(mercadopagoWebhookRouter, '/api/webhooks/mercadopago', null, async (baseUrl) => {
            await fetch(`${baseUrl}/api/webhooks/mercadopago?data.id=${dataId}&type=payment`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-signature': header, 'x-request-id': requestId },
                body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
            });
            await new Promise(r => setTimeout(r, 150));

            assert.equal(state.fetchCalls.length, 1, 'debe haber consultado el pago real en la API de MP');
            const couponCalls = state.rpcCalls.filter(c => c.fnName === 'consume_discount_code');
            assert.equal(couponCalls.length, 1);
            assert.equal(couponCalls[0].params.p_code_id, 'coupon-abc');
            assert.equal(couponCalls[0].params.p_payment_ref, dataId);
        });
    });
});

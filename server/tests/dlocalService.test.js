/**
 * tests/dlocalService.test.js
 *
 * Unit tests para server/services/dlocalService.js (25 dic 2026, agregado
 * a pedido del dueño -- "cobrar con dlocal con paypal y que el cliente
 * elija"). Corre offline: global.fetch se mockea acá mismo, no pega a la
 * API real de dLocal.
 */
'use strict';

const { test, describe, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.DLOCAL_LOGIN      = 'login-test';
process.env.DLOCAL_TRANS_KEY  = 'trans-key-test';
process.env.DLOCAL_SECRET_KEY = 'secret-test';

const dlocalService = require('../services/dlocalService');

const realFetch = global.fetch;
let fetchCalls = [];
let nextResponse = null;

beforeEach(() => {
    fetchCalls = [];
    nextResponse = null;
    global.fetch = async (url, opts) => {
        fetchCalls.push({ url: String(url), opts });
        const body = nextResponse ?? {};
        return { ok: nextResponse?.__httpOk ?? true, status: nextResponse?.__httpStatus ?? 200, json: async () => body };
    };
});
after(() => { global.fetch = realFetch; });

describe('dlocalService.isEnabled', () => {
    test('true cuando están las 3 variables', () => {
        assert.equal(dlocalService.isEnabled(), true);
    });
    test('false si falta alguna', () => {
        const prev = process.env.DLOCAL_SECRET_KEY;
        delete process.env.DLOCAL_SECRET_KEY;
        assert.equal(dlocalService.isEnabled(), false);
        process.env.DLOCAL_SECRET_KEY = prev;
    });
});

describe('dlocalService.createPayment', () => {
    test('manda Authorization V2-HMAC-SHA256 y X-Date, devuelve paymentId/redirectUrl', async () => {
        nextResponse = { id: 'D-4-abc', status: 'PENDING', redirect_url: 'https://sandbox.dlocal.com/collect/pay/abc' };
        const result = await dlocalService.createPayment({
            plan: 'pro', amount: 147, country: 'MX', tenantId: 'tenant-1',
            email: 'a@b.com', name: 'Juan Perez', document: '12345678',
        });
        assert.equal(result.paymentId, 'D-4-abc');
        assert.equal(result.redirectUrl, 'https://sandbox.dlocal.com/collect/pay/abc');
        assert.match(result.orderId, /^ALEXIO_tenant-1_pro_\d+$/);

        assert.equal(fetchCalls.length, 1);
        assert.equal(fetchCalls[0].url, 'https://api.dlocal.com/payments');
        const headers = fetchCalls[0].opts.headers;
        assert.ok(headers['X-Date']);
        assert.match(headers['Authorization'], /^V2-HMAC-SHA256, Signature: [a-f0-9]{64}$/);
        assert.equal(headers['X-Login'], 'login-test');
        assert.equal(headers['X-Trans-Key'], 'trans-key-test');

        const sentBody = JSON.parse(fetchCalls[0].opts.body);
        assert.equal(sentBody.currency, 'USD');
        assert.equal(sentBody.payment_method_flow, 'REDIRECT');
        assert.equal(sentBody.payer.document, '12345678');
        assert.ok(!sentBody.payment_method_id, 'REDIRECT no debe fijar payment_method_id');
    });

    test('sin document -> rechaza antes de llamar a la API', async () => {
        await assert.rejects(
            () => dlocalService.createPayment({ plan: 'pro', amount: 147, country: 'MX', tenantId: 't1', email: 'a@b.com', name: 'x', document: '' }),
            /document/
        );
        assert.equal(fetchCalls.length, 0);
    });

    test('respuesta sin redirect_url -> lanza error', async () => {
        nextResponse = { id: 'D-4-xyz', status: 'PENDING' };
        await assert.rejects(
            () => dlocalService.createPayment({ plan: 'pro', amount: 147, country: 'MX', tenantId: 't1', email: 'a@b.com', name: 'x', document: '123' }),
            /redirect_url/
        );
    });

    test('API de dLocal devuelve error -> lanza con el mensaje del proveedor', async () => {
        nextResponse = { __httpOk: false, __httpStatus: 400, message: 'Invalid country' };
        await assert.rejects(
            () => dlocalService.createPayment({ plan: 'pro', amount: 147, country: 'ZZ', tenantId: 't1', email: 'a@b.com', name: 'x', document: '123' }),
            /Invalid country/
        );
    });
});

describe('dlocalService.verifyNotificationSignature', () => {
    function validAuth(login, secret, xDate, rawBody) {
        const hex = crypto.createHmac('sha256', secret).update(`${login}${xDate}${rawBody}`, 'utf-8').digest('hex');
        return `V2-HMAC-SHA256, Signature: ${hex}`;
    }

    test('firma correcta -> true', () => {
        const xDate = new Date().toISOString();
        const rawBody = JSON.stringify({ id: 'pay-1', status: 'PAID' });
        const auth = validAuth('login-test', 'secret-test', xDate, rawBody);
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: auth, 'x-date': xDate }, rawBody), true);
    });

    test('body alterado después de firmar -> false', () => {
        const xDate = new Date().toISOString();
        const rawBody = JSON.stringify({ id: 'pay-1', status: 'PAID' });
        const auth = validAuth('login-test', 'secret-test', xDate, rawBody);
        const tamperedBody = JSON.stringify({ id: 'pay-1', status: 'PAID', amount: 999999 });
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: auth, 'x-date': xDate }, tamperedBody), false);
    });

    test('secret incorrecto -> false', () => {
        const xDate = new Date().toISOString();
        const rawBody = JSON.stringify({ id: 'pay-1', status: 'PAID' });
        const auth = validAuth('login-test', 'secret-equivocado', xDate, rawBody);
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: auth, 'x-date': xDate }, rawBody), false);
    });

    test('faltan headers -> false, sin excepción', () => {
        assert.equal(dlocalService.verifyNotificationSignature({}, '{}'), false);
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: 'basura' }, '{}'), false);
    });
});

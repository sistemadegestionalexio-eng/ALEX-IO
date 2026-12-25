/**
 * tests/dlocalService.test.js
 *
 * Unit tests para server/services/dlocalService.js -- dLocal GO (API
 * distinta de dLocal Payments, corregido 25 dic 2026 después de confirmar
 * el dashboard real del dueño). Corre offline: global.fetch se mockea acá
 * mismo, no pega a la API real de dLocal Go.
 */
'use strict';

const { test, describe, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.DLOCAL_GO_API_KEY    = 'apikey-test';
process.env.DLOCAL_GO_SECRET_KEY = 'secret-test';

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
    test('true cuando están las 2 variables', () => {
        assert.equal(dlocalService.isEnabled(), true);
    });
    test('false si falta alguna', () => {
        const prev = process.env.DLOCAL_GO_SECRET_KEY;
        delete process.env.DLOCAL_GO_SECRET_KEY;
        assert.equal(dlocalService.isEnabled(), false);
        process.env.DLOCAL_GO_SECRET_KEY = prev;
    });
});

describe('dlocalService.createPayment', () => {
    test('manda Authorization: Bearer API_KEY:SECRET_KEY, devuelve paymentId/redirectUrl', async () => {
        nextResponse = { id: 'DP-4-abc', status: 'PENDING', redirect_url: 'https://sandbox.dlocalgo.com/checkout/abc' };
        const result = await dlocalService.createPayment({
            plan: 'pro', amount: 147, country: 'MX', tenantId: 'tenant-1',
            email: 'a@b.com', name: 'Juan Perez', document: '12345678',
        });
        assert.equal(result.paymentId, 'DP-4-abc');
        assert.equal(result.redirectUrl, 'https://sandbox.dlocalgo.com/checkout/abc');
        assert.match(result.orderId, /^ALEXIO_tenant-1_pro_\d+$/);

        assert.equal(fetchCalls.length, 1);
        assert.match(fetchCalls[0].url, /\/v1\/payments$/);
        assert.equal(fetchCalls[0].opts.headers['Authorization'], 'Bearer apikey-test:secret-test');

        const sentBody = JSON.parse(fetchCalls[0].opts.body);
        assert.equal(sentBody.currency, 'USD');
        assert.equal(sentBody.payer.document, '12345678');
        assert.ok(!sentBody.payment_method_flow, 'dLocal Go no usa payment_method_flow');
    });

    test('sin document -> rechaza antes de llamar a la API', async () => {
        await assert.rejects(
            () => dlocalService.createPayment({ plan: 'pro', amount: 147, country: 'MX', tenantId: 't1', email: 'a@b.com', name: 'x', document: '' }),
            /document/
        );
        assert.equal(fetchCalls.length, 0);
    });

    test('respuesta sin redirect_url -> lanza error', async () => {
        nextResponse = { id: 'DP-4-xyz', status: 'PENDING' };
        await assert.rejects(
            () => dlocalService.createPayment({ plan: 'pro', amount: 147, country: 'MX', tenantId: 't1', email: 'a@b.com', name: 'x', document: '123' }),
            /redirect_url/
        );
    });

    test('API de dLocal Go devuelve error -> lanza con el mensaje del proveedor', async () => {
        nextResponse = { __httpOk: false, __httpStatus: 400, message: 'Invalid country' };
        await assert.rejects(
            () => dlocalService.createPayment({ plan: 'pro', amount: 147, country: 'ZZ', tenantId: 't1', email: 'a@b.com', name: 'x', document: '123' }),
            /Invalid country/
        );
    });
});

describe('dlocalService.getPayment', () => {
    test('consulta GET /v1/payments/:id y devuelve el body', async () => {
        nextResponse = { id: 'DP-9', status: 'PAID', order_id: 'ALEXIO_tenant-9_pro_1' };
        const payment = await dlocalService.getPayment('DP-9');
        assert.equal(payment.status, 'PAID');
        assert.match(fetchCalls[0].url, /\/v1\/payments\/DP-9$/);
        assert.equal(fetchCalls[0].opts.headers['Authorization'], 'Bearer apikey-test:secret-test');
    });

    test('error del proveedor -> lanza', async () => {
        nextResponse = { __httpOk: false, __httpStatus: 404, message: 'Not found' };
        await assert.rejects(() => dlocalService.getPayment('DP-nope'), /Not found/);
    });
});

describe('dlocalService.verifyNotificationSignature', () => {
    function validAuth(apiKey, secret, rawBody) {
        const hex = crypto.createHmac('sha256', secret).update(`${apiKey}${rawBody}`, 'utf-8').digest('hex');
        return `V2-HMAC-SHA256, Signature: ${hex}`;
    }

    test('firma correcta -> true', () => {
        const rawBody = JSON.stringify({ payment_id: 'DP-1' });
        const auth = validAuth('apikey-test', 'secret-test', rawBody);
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: auth }, rawBody), true);
    });

    test('body alterado después de firmar -> false', () => {
        const rawBody = JSON.stringify({ payment_id: 'DP-1' });
        const auth = validAuth('apikey-test', 'secret-test', rawBody);
        const tamperedBody = JSON.stringify({ payment_id: 'DP-2' });
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: auth }, tamperedBody), false);
    });

    test('secret incorrecto -> false', () => {
        const rawBody = JSON.stringify({ payment_id: 'DP-1' });
        const auth = validAuth('apikey-test', 'secret-equivocado', rawBody);
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: auth }, rawBody), false);
    });

    test('falta header -> false, sin excepción', () => {
        assert.equal(dlocalService.verifyNotificationSignature({}, '{}'), false);
        assert.equal(dlocalService.verifyNotificationSignature({ authorization: 'basura' }, '{}'), false);
    });
});

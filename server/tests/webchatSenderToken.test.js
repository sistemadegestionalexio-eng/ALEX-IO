/**
 * tests/webchatSenderToken.test.js — LC1 (12 dic 2026).
 *
 * utils/webchatSenderToken.js firma el senderId del WebChat público para
 * que el cliente no pueda inventar/reutilizar el de otro visitante. Tests
 * puros de la lógica HMAC, sin HTTP.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.WEBCHAT_SENDER_SECRET = 'test_secret_webchat_sender_token';
const { signSenderId, verifySenderId, issueSenderId } = require('../utils/webchatSenderToken');

test('issueSenderId -- devuelve un senderId con firma que verifica OK para ese mismo tenant', () => {
    const { senderId, signature } = issueSenderId('tenant_1');
    assert.ok(senderId.startsWith('web_'));
    assert.equal(verifySenderId('tenant_1', senderId, signature), true);
});

test('verifySenderId -- rechaza una firma de OTRO senderId (no se puede inventar uno nuevo con una firma vieja)', () => {
    const { senderId, signature } = issueSenderId('tenant_1');
    assert.equal(verifySenderId('tenant_1', 'otro_senderId_cualquiera', signature), false);
    assert.equal(verifySenderId('tenant_1', senderId + 'x', signature), false);
});

test('verifySenderId -- una firma válida para el tenant A no sirve para el mismo senderId bajo el tenant B', () => {
    const { senderId, signature } = issueSenderId('tenant_A');
    assert.equal(verifySenderId('tenant_B', senderId, signature), false);
});

test('verifySenderId -- rechaza firma manipulada/truncada', () => {
    const { senderId, signature } = issueSenderId('tenant_1');
    assert.equal(verifySenderId('tenant_1', senderId, signature.slice(0, -2)), false);
    assert.equal(verifySenderId('tenant_1', senderId, signature + 'AA'), false);
});

test('verifySenderId -- false si falta cualquiera de los 3 campos', () => {
    const { senderId, signature } = issueSenderId('tenant_1');
    assert.equal(verifySenderId(null, senderId, signature), false);
    assert.equal(verifySenderId('tenant_1', null, signature), false);
    assert.equal(verifySenderId('tenant_1', senderId, null), false);
});

test('signSenderId -- determinístico (mismo input, misma firma)', () => {
    const a = signSenderId('tenant_1', 'web_abc');
    const b = signSenderId('tenant_1', 'web_abc');
    assert.equal(a, b);
});

test('issueSenderId -- dos llamadas devuelven senderIds distintos (entropía real, no reutiliza)', () => {
    const first = issueSenderId('tenant_1');
    const second = issueSenderId('tenant_1');
    assert.notEqual(first.senderId, second.senderId);
});

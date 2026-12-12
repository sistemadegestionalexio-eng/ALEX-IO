/**
 * tests/zernioOAuthStateSecret.test.js — ZN1 del pedido del dueño
 * (12 dic 2026): utils/zernioConnect.js firmaba el state de OAuth con
 * ZERNIO_OAUTH_STATE_SECRET || JWT_SECRET || getJwtSecret() -- si el
 * primero no estaba configurado, caía a un secreto de OTRO dominio
 * (sesiones JWT), dejando forjar un state válido para cualquier
 * tenant/instancia con solo conocer JWT_SECRET (o el default hardcodeado
 * de getJwtSecret() en desarrollo). Debe fallar cerrado, nunca caer.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

test('ZN1 -- sin ZERNIO_OAUTH_STATE_SECRET, createOAuthState falla cerrado (no cae a JWT_SECRET)', (t) => {
    const prevZernio = process.env.ZERNIO_OAUTH_STATE_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    delete process.env.ZERNIO_OAUTH_STATE_SECRET;
    process.env.JWT_SECRET = 'secreto-de-sesiones-jwt-no-deberia-usarse-aca';
    t.after(() => {
        if (prevZernio === undefined) delete process.env.ZERNIO_OAUTH_STATE_SECRET; else process.env.ZERNIO_OAUTH_STATE_SECRET = prevZernio;
        if (prevJwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prevJwt;
    });

    const { createOAuthState } = freshRequire('utils/zernioConnect.js');
    assert.throws(
        () => createOAuthState({ tenantId: 't1', instanceId: 'i1', platform: 'whatsapp' }),
        /ZERNIO_OAUTH_STATE_SECRET/
    );
});

test('ZN1 -- sin ZERNIO_OAUTH_STATE_SECRET ni JWT_SECRET, también falla cerrado', (t) => {
    const prevZernio = process.env.ZERNIO_OAUTH_STATE_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    delete process.env.ZERNIO_OAUTH_STATE_SECRET;
    delete process.env.JWT_SECRET;
    t.after(() => {
        if (prevZernio === undefined) delete process.env.ZERNIO_OAUTH_STATE_SECRET; else process.env.ZERNIO_OAUTH_STATE_SECRET = prevZernio;
        if (prevJwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prevJwt;
    });

    const { createOAuthState } = freshRequire('utils/zernioConnect.js');
    assert.throws(
        () => createOAuthState({ tenantId: 't1', instanceId: 'i1', platform: 'whatsapp' }),
        /ZERNIO_OAUTH_STATE_SECRET/
    );
});

test('ZN1 -- con ZERNIO_OAUTH_STATE_SECRET configurado, el round-trip firma/verifica funciona normal', (t) => {
    const prevZernio = process.env.ZERNIO_OAUTH_STATE_SECRET;
    process.env.ZERNIO_OAUTH_STATE_SECRET = 'secreto-real-de-zernio-para-este-test';
    t.after(() => {
        if (prevZernio === undefined) delete process.env.ZERNIO_OAUTH_STATE_SECRET; else process.env.ZERNIO_OAUTH_STATE_SECRET = prevZernio;
    });

    const { createOAuthState, verifyOAuthState } = freshRequire('utils/zernioConnect.js');
    const state = createOAuthState({ tenantId: 'tenant_x', instanceId: 'inst_y', platform: 'instagram' });
    const verified = verifyOAuthState(state);
    assert.equal(verified.tenantId, 'tenant_x');
    assert.equal(verified.instanceId, 'inst_y');
    assert.equal(verified.platform, 'instagram');
});

test('ZN1 -- un state firmado con JWT_SECRET (comportamiento viejo) NO debe verificar con el secreto real de Zernio', (t) => {
    // Simula el ataque que el bug permitía: alguien con JWT_SECRET firma un
    // state a mano, igual que hacía el código viejo con el fallback.
    const prevZernio = process.env.ZERNIO_OAUTH_STATE_SECRET;
    process.env.ZERNIO_OAUTH_STATE_SECRET = 'secreto-real-de-zernio-distinto-del-jwt';
    t.after(() => {
        if (prevZernio === undefined) delete process.env.ZERNIO_OAUTH_STATE_SECRET; else process.env.ZERNIO_OAUTH_STATE_SECRET = prevZernio;
    });

    const { verifyOAuthState } = freshRequire('utils/zernioConnect.js');
    const crypto = require('crypto');
    const payload = { tenantId: 'victima', instanceId: 'inst', platform: 'whatsapp', nonce: 'x', issuedAt: Date.now() };
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const forgedWithJwtSecret = crypto.createHmac('sha256', 'secreto-de-sesiones-jwt-filtrado').update(body).digest('base64url');
    const forgedState = `${body}.${forgedWithJwtSecret}`;

    assert.throws(() => verifyOAuthState(forgedState), /invalid_state_signature/);
});

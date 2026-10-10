const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { verifyLocalJwtForSocket } = require('../services/socketAuth');

const SECRET = 'test-secret-socket-auth';

// Auditoría 43277ea, bug #1: el middleware de Socket.IO (index.js) usaba el
// mismo JWT_SECRET que authenticateTenant pero nunca rechazaba un JWT de
// alumno (role:'STUDENT') -- cualquier email registrado como alumno de un
// tenant con addon de tutor/coach podía unirse a la sala `tenant:${tenantId}`
// del negocio real (wa_qr/wa_log/livechat:outbound). verifyLocalJwtForSocket
// es la lógica extraída para poder probar este rechazo sin requerir todo
// index.js (que llama a server.listen() al cargarse).

test('verifyLocalJwtForSocket rejects a STUDENT-role token', () => {
    const studentToken = jwt.sign(
        { tenantId: 'tenant_abc', studentId: 'student_123', email: 'alumno@example.com', role: 'STUDENT' },
        SECRET,
        { algorithm: 'HS256', expiresIn: '30d' }
    );

    assert.throws(
        () => verifyLocalJwtForSocket(studentToken, SECRET),
        (err) => err.code === 'STUDENT_TOKEN_NOT_ALLOWED'
    );
});

test('verifyLocalJwtForSocket accepts a normal business token and returns tenant/role', () => {
    const token = jwt.sign(
        { tenantId: 'tenant_abc', email: 'owner@example.com', role: 'OWNER' },
        SECRET,
        { algorithm: 'HS256', expiresIn: '1h' }
    );

    const tenant = verifyLocalJwtForSocket(token, SECRET);
    assert.equal(tenant.id, 'tenant_abc');
    assert.equal(tenant.role, 'OWNER');
});

test('verifyLocalJwtForSocket defaults role to OWNER when the token has no role', () => {
    const token = jwt.sign({ tenantId: 'tenant_xyz' }, SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    const tenant = verifyLocalJwtForSocket(token, SECRET);
    assert.equal(tenant.role, 'OWNER');
});

test('verifyLocalJwtForSocket rejects an invalid signature (wrong secret)', () => {
    const token = jwt.sign({ tenantId: 'tenant_abc', role: 'OWNER' }, SECRET, { algorithm: 'HS256', expiresIn: '1h' });
    assert.throws(() => verifyLocalJwtForSocket(token, 'a-different-secret'));
});

test('verifyLocalJwtForSocket rejects a SUPERADMIN-signed STUDENT token the same way', () => {
    // Confirma que el rechazo depende solo de decoded.role, sin importar
    // qué otros campos lleve el payload.
    const forgedToken = jwt.sign(
        { tenantId: 'tenant_superadmin', role: 'STUDENT', forged: true },
        SECRET,
        { algorithm: 'HS256', expiresIn: '1h' }
    );
    assert.throws(
        () => verifyLocalJwtForSocket(forgedToken, SECRET),
        (err) => err.code === 'STUDENT_TOKEN_NOT_ALLOWED'
    );
});

/**
 * tests/a18Dic10Fixes.test.js — 10 dic 2026.
 *
 * Cubre 3 bugs reales encontrados en la auditoría A18 de hoy (escrituras
 * de Supabase sin chequear `error`), confirmados por una pasada de
 * revisión dedicada:
 *  1) metaTokenRefreshService.refreshMetaToken() -- si falla el update que
 *     guarda el token renovado, antes igual devolvía success:true y
 *     refreshExpiringTokens() nunca entraba a marcar la cuenta
 *     'needs_reauth' ni avisar al tenant.
 *  2) routes/partners.js -- aprobar un payout: si falla vincular las
 *     commissions al payout_id, antes seguía sin avisar -- riesgo de
 *     doble pago en la próxima aprobación (status='approved' AND
 *     payout_id IS NULL vuelve a traer las mismas commissions).
 *  3) routes/signupVerification.js -- si falla el update de `verified_at`,
 *     antes igual se devolvía un token válido con desacuerdo silencioso
 *     contra la base (mismo bug duplicado en studentAuth.js e
 *     interviewCoachAuth.js, fix idéntico, no retesteado acá por ser
 *     copia exacta del mismo patrón).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');

function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}
function mockPackage(pkgName, exportsObj) {
    const full = require.resolve(pkgName);
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

// express-rate-limit crea un setInterval propio por cada instancia que nunca
// se limpia solo -- con 2 rutas reales montadas en este archivo eso deja el
// proceso colgado después de que terminan los tests. No se testea rate
// limiting acá, así que se mockea por un passthrough.
mockPackage('express-rate-limit', () => (_req, _res, next) => next());
function freshRequire(relFromServer) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    delete require.cache[full];
    return require(full);
}

test('metaTokenRefreshService.refreshMetaToken -- tira si falla el update del token renovado', async () => {
    mockPackage('axios', {
        get: async () => ({ data: { access_token: 'nuevo-token', expires_in: 5184000 } }),
    });
    mockModule('utils/encryptionHelper.js', {
        encrypt: (v) => `enc:${v}`,
        decrypt: (v) => v.replace(/^enc:/, ''),
    });
    mockModule('services/supabaseClient.js', {
        supabase: {
            from: (table) => ({
                select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'acc1', access_token_encrypted: 'enc:viejo', token_expires_at: new Date().toISOString() }, error: null }) }) }),
                update: () => ({ eq: async () => ({ error: { message: 'conexion perdida' } }) }),
            }),
        },
    });
    const { refreshMetaToken } = freshRequire('services/metaTokenRefreshService.js');

    await assert.rejects(
        () => refreshMetaToken('acc1'),
        /No se pudo guardar el token renovado/,
        'debería tirar en vez de reportar éxito cuando el update falla',
    );
});

test('routes/partners.js -- aprobar payout: avisa con 207 si falla vincular las commissions (evita doble pago)', async () => {
    const express = require('express');
    mockModule('middleware/auth.js', {
        authenticateTenant: (req, _res, next) => { req.user = { id: 'admin1', role: 'SUPERADMIN' }; next(); },
        requireRole: () => (_req, _res, next) => next(),
        getJwtSecret: () => 'test-secret',
    });
    const fakeSupabase = {
        from: (table) => {
            if (table === 'payouts') {
                return { update: () => ({ eq: () => ({ select: () => ({ single: async () => ({ data: { id: 'payout1', partner_id: 'p1', amount: 100 }, error: null }) }) }) }) };
            }
            if (table === 'commissions') {
                return { update: () => ({ eq: () => ({ eq: () => ({ is: async () => ({ error: { message: 'timeout' } }) }) }) }) };
            }
            if (table === 'partner_audit_logs') {
                return { insert: async () => ({ error: null }) };
            }
            throw new Error(`tabla inesperada en el test: ${table}`);
        },
    };
    mockPackage('@supabase/supabase-js', { createClient: () => fakeSupabase });

    const router = freshRequire('routes/partners.js');
    const app = express();
    app.use(express.json());
    app.use('/api/partners', router);

    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/partners/admin/payouts/payout1/approve`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payoutReference: 'REF123' }),
        });
        const body = await res.json();
        assert.equal(res.status, 207, 'debería devolver 207 (éxito parcial), no 200, cuando el link de commissions falla');
        assert.equal(body.partial, true);
        assert.match(body.warning, /doble pago/);
    } finally {
        // fetch() nativo reusa el socket keep-alive -- server.close() solo
        // deja de aceptar conexiones NUEVAS y espera a que las existentes
        // cierren solas, lo cual nunca pasa acá y deja el proceso colgado.
        server.closeAllConnections();
        server.close();
    }
});

test('routes/signupVerification.js -- /verify tira 500 y NO emite token si falla el update de verified_at', async () => {
    const express = require('express');
    process.env.JWT_SECRET = 'test-secret';
    const otpHash = crypto.createHmac('sha256', 'test-secret').update('123456').digest('hex');

    // signupVerification.js solo usa buildTemplateComponents en /start (no en
    // /verify, lo único que este test ejercita), pero requerirlo arrastra
    // services/redisService.js, que abre un cliente Redis real con sus
    // propios timers de reconexión y deja el proceso colgado después de los
    // tests. Se mockea para no pagar ese costo.
    mockModule('services/followUpAgentService.js', { buildTemplateComponents: () => ({}) });
    mockModule('services/supabaseClient.js', {
        supabaseAdmin: {
            from: () => ({
                select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'signup1', otp_code_hash: otpHash, otp_expires_at: new Date(Date.now() + 60000).toISOString(), otp_attempts: 0, verified_at: null }, error: null }) }) }),
                update: () => ({ eq: async () => ({ error: { message: 'disco lleno' } }) }),
            }),
        },
    });

    const router = freshRequire('routes/signupVerification.js');
    const app = express();
    app.use(express.json());
    app.use('/api/signup', router);

    const server = app.listen(0);
    const { port } = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${port}/api/signup/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ signupId: crypto.randomUUID(), code: '123456' }),
        });
        const body = await res.json();
        assert.equal(res.status, 500, `no debería responder éxito si el update de verified_at falló (body=${JSON.stringify(body)})`);
        assert.ok(!body.verificationToken, 'no debería emitir un token de verificación sin haber guardado verified_at');
    } finally {
        server.closeAllConnections();
        server.close();
    }
});

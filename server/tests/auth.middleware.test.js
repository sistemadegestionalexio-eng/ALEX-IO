const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// 22 agosto 2026: el camino de JWT local del middleware ahora revuelve el
// plan real vía resolveTenantPlan() en cada request (mismo fix que ya tenía
// el camino de Supabase Auth) en vez de confiar en decoded.plan -- un JWT
// viejo, emitido antes de que SuperAdmin subiera de plan a un tenant, ya no
// puede quedar "pegado" mostrando candados de un plan vencido. Se mockea
// planResolver.js para poder probar esto de forma determinística, sin
// depender de una conexión real a Supabase (que este entorno de test no
// tiene -- ver nota en el resto de la suite).
function mockModule(relFromServer, exportsObj) {
    const full = require.resolve(path.join(__dirname, '..', relFromServer));
    require.cache[full] = { id: full, filename: full, loaded: true, exports: exportsObj };
}

// 21 octubre 2026: igual que arriba, pero para membresía de equipo (sección
// 104/146 de CLAUDE.md) -- el camino de JWT local ahora re-chequea en vivo
// contra team_members (vía teamResolver.js) cuando el token trae
// isTeamMember:true + userId, en vez de confiar ciegamente en el booleano
// embebido durante las 24hs de vida del token. Mapa mutable por test --
// cada test carga el resultado que quiere que "team_members" devuelva para
// un userId dado antes de firmar su propio token.
const TEAM_RESOLVER_RESULTS = {};

let jwt;
let authenticateTenant;
let getJwtSecret;
let loadError = null;

try {
    jwt = require('jsonwebtoken');
    mockModule('utils/planResolver.js', {
        resolveTenantPlan: async () => 'PRO'
    });
    mockModule('utils/teamResolver.js', {
        resolveEffectiveTenantId: async (db, userId) =>
            TEAM_RESOLVER_RESULTS[userId] || { tenantId: userId, isTeamMember: false }
    });
    ({ authenticateTenant, getJwtSecret } = require('../middleware/auth'));
} catch (error) {
    loadError = error;
}

test('DEPENDENCY CHECK: auth middleware loads correctly', () => {
    if (loadError) {
        assert.fail(`Cannot run auth tests — missing dependency: ${loadError.message}. Run 'npm install' in the server directory.`);
    }
    assert.ok(jwt, 'jsonwebtoken loaded');
    assert.ok(authenticateTenant, 'authenticateTenant loaded');
    assert.ok(getJwtSecret, 'getJwtSecret loaded');
});

function createRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
}

test('authenticateTenant returns 401 when Authorization header is missing', () => {
    const req = { headers: {} };
    const res = createRes();
    let called = false;

    authenticateTenant(req, res, () => {
        called = true;
    });

    assert.equal(called, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
});

test('authenticateTenant returns 401 when bearer token is empty', () => {
    const req = { headers: { authorization: 'Bearer   ' } };
    const res = createRes();
    let called = false;

    authenticateTenant(req, res, () => {
        called = true;
    });

    assert.equal(called, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
});

test('authenticateTenant returns 403 when token is invalid', () => {
    const req = { headers: { authorization: 'Bearer invalid.token.value' } };
    const res = createRes();
    let called = false;

    authenticateTenant(req, res, () => {
        called = true;
    });

    assert.equal(called, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'INVALID_TOKEN');
});

test('authenticateTenant injects tenant and calls next when token is valid', async () => {
    const token = jwt.sign(
        { tenantId: 'tenant_abc', email: 'owner@example.com', plan: 'PRO', role: 'OWNER' },
        getJwtSecret(),
        { expiresIn: '1h' }
    );

    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createRes();

    await new Promise((resolve, reject) => {
        authenticateTenant(req, res, (err) => {
            if (err) reject(err);
            else resolve();
        }).catch(reject);
    });

    assert.equal(req.tenant.id, 'tenant_abc');
    assert.equal(req.tenant.email, 'owner@example.com');
    assert.equal(req.tenant.plan, 'PRO');
    assert.equal(req.tenant.role, 'OWNER');
});

test('authenticateTenant ignores a stale plan baked into the JWT and uses the real one instead', async () => {
    // El token dice 'FREE' -- simula un tenant que se logueó ANTES de que
    // SuperAdmin lo subiera de plan. resolveTenantPlan() está mockeado acá
    // arriba para devolver 'PRO' -- si el middleware siguiera confiando en
    // decoded.plan, este assert fallaría con 'FREE'.
    const token = jwt.sign(
        { tenantId: 'tenant_stale', email: 'stale@example.com', plan: 'FREE', role: 'OWNER' },
        getJwtSecret(),
        { expiresIn: '1h' }
    );

    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createRes();

    await new Promise((resolve, reject) => {
        authenticateTenant(req, res, (err) => {
            if (err) reject(err);
            else resolve();
        }).catch(reject);
    });

    assert.equal(req.tenant.id, 'tenant_stale');
    assert.equal(req.tenant.plan, 'PRO');
});

// 3 oct 2026: hallazgo crítico (investigación de integración con Puentes
// Globales) -- un JWT de alumno (role: 'STUDENT', mismo JWT_SECRET que el
// de negocio) pasaba authenticateTenant como si fuera el dueño del tenant.
// Confirma que la rama de JWT local lo rechaza con 403 ANTES de llamar a
// setAuthContext/next -- nunca debe llegar a comportarse como un tenant real.
test('authenticateTenant rejects a STUDENT-role token with 403, never calls next', async () => {
    const studentToken = jwt.sign(
        { tenantId: 'tenant_abc', studentId: 'student_123', email: 'alumno@example.com', role: 'STUDENT' },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '30d' }
    );

    const req = { headers: { authorization: `Bearer ${studentToken}` } };
    const res = createRes();
    let called = false;

    await authenticateTenant(req, res, () => {
        called = true;
    });

    assert.equal(called, false, 'next() nunca debe llamarse para un token de alumno');
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'STUDENT_TOKEN_NOT_ALLOWED');
    assert.equal(req.tenant, undefined, 'req.tenant nunca debe poblarse para un token de alumno');
});

// 21 octubre 2026 -- sección 104/146: un miembro de equipo revocado seguía
// con acceso hasta 24hs porque isTeamMember nunca se re-chequeaba en vivo.
test('un miembro de equipo activo (confirmado en vivo contra team_members) pasa normal', async () => {
    TEAM_RESOLVER_RESULTS['user_member_active'] = { tenantId: 'tenant_owner_1', isTeamMember: true };
    const token = jwt.sign(
        { tenantId: 'tenant_owner_1', userId: 'user_member_active', email: 'member@example.com', role: 'OWNER', isTeamMember: true },
        getJwtSecret(),
        { expiresIn: '1h' }
    );
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createRes();
    let called = false;

    await authenticateTenant(req, res, () => { called = true; });

    assert.equal(called, true, 'next() debe llamarse para un miembro activo');
    assert.equal(req.tenant.id, 'tenant_owner_1');
    assert.equal(req.tenant.isTeamMember, true);
});

test('un miembro de equipo REVOCADO (team_members ya no lo tiene activo) es rechazado con 401, aunque el token diga lo contrario', async () => {
    TEAM_RESOLVER_RESULTS['user_member_revoked'] = { tenantId: 'user_member_revoked', isTeamMember: false };
    const token = jwt.sign(
        { tenantId: 'tenant_owner_1', userId: 'user_member_revoked', email: 'revoked@example.com', role: 'OWNER', isTeamMember: true },
        getJwtSecret(),
        { expiresIn: '1h' }
    );
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createRes();
    let called = false;

    await authenticateTenant(req, res, () => { called = true; });

    assert.equal(called, false, 'next() nunca debe llamarse para un miembro revocado');
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'TEAM_ACCESS_REVOKED');
});

test('un miembro de equipo REASIGNADO a otro tenant es rechazado (mismatch de tenantId), no se filtra al tenant viejo', async () => {
    TEAM_RESOLVER_RESULTS['user_member_reassigned'] = { tenantId: 'tenant_owner_2_NUEVO', isTeamMember: true };
    const token = jwt.sign(
        { tenantId: 'tenant_owner_1_VIEJO', userId: 'user_member_reassigned', email: 'reassigned@example.com', role: 'OWNER', isTeamMember: true },
        getJwtSecret(),
        { expiresIn: '1h' }
    );
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createRes();
    let called = false;

    await authenticateTenant(req, res, () => { called = true; });

    assert.equal(called, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.code, 'TEAM_ACCESS_REVOKED');
});

test('un token VIEJO (isTeamMember:true sin userId, emitido antes de este fix) sigue funcionando sin romperse -- no se intenta el chequeo en vivo', async () => {
    const token = jwt.sign(
        { tenantId: 'tenant_owner_1', email: 'legacy@example.com', role: 'OWNER', isTeamMember: true },
        getJwtSecret(),
        { expiresIn: '1h' }
    );
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = createRes();
    let called = false;

    await authenticateTenant(req, res, () => { called = true; });

    assert.equal(called, true, 'un token legacy sin userId no debe romperse');
    assert.equal(req.tenant.isTeamMember, true, 'debe seguir confiando en el valor embebido, sin userId no hay nada que re-chequear');
});

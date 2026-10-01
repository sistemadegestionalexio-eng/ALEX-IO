/**
 * server/middleware/studentAuth.js
 *
 * Verificación del JWT de alumno (role: 'STUDENT'), emitido por
 * routes/studentAuth.js. A propósito NO reusa authenticateTenant
 * (middleware/auth.js) -- ese middleware resuelve plan/partners/
 * white-label/isTeamMember, conceptos de cuenta de NEGOCIO que no
 * aplican a un alumno. Mismo JWT_SECRET (getJwtSecret()), algoritmo
 * fijado a HS256 -- mismo criterio de "nunca confiar en el algoritmo que
 * declara el propio token" ya aplicado en el resto del proyecto.
 */
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('./auth');

function authenticateStudent(req, res, next) {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'No autenticado' });

    try {
        const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
        if (decoded.role !== 'STUDENT' || !decoded.tenantId || !decoded.studentId) {
            return res.status(401).json({ error: 'Token inválido' });
        }
        req.student = { tenantId: decoded.tenantId, studentId: decoded.studentId, email: decoded.email };
        next();
    } catch (err) {
        return res.status(401).json({ error: 'Sesión inválida o vencida' });
    }
}

module.exports = { authenticateStudent };

const jwt = require('jsonwebtoken');

/**
 * Verifica un token local (ALEX IO JWT) para la auth de Socket.IO.
 * Extraído de index.js para poder testearlo sin requerir todo el módulo
 * (que llama a server.listen() al cargarse).
 *
 * Mismo criterio que authenticateTenant (middleware/auth.js, auditoría
 * 43277ea bug #1): un JWT de alumno (role:'STUDENT') se firma con el mismo
 * JWT_SECRET que el de negocio -- nunca debe autenticar una sesión de
 * Socket.IO como si fuera el dueño del tenant (esa sala recibe wa_qr/wa_log/
 * livechat:outbound del negocio real).
 *
 * @throws si la firma/formato es inválido (igual que jwt.verify), o si es
 *         un token de alumno (error.code === 'STUDENT_TOKEN_NOT_ALLOWED').
 */
function verifyLocalJwtForSocket(token, secret) {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (decoded.role === 'STUDENT') {
        const err = new Error('Authentication error: student token not allowed');
        err.code = 'STUDENT_TOKEN_NOT_ALLOWED';
        throw err;
    }
    return { id: decoded.tenantId, role: decoded.role || 'OWNER' };
}

module.exports = { verifyLocalJwtForSocket };

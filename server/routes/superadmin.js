/**
 * server/routes/superadmin.js
 *
 * Montar en index.js:
 *   const superadminRouter = require('./routes/superadmin');
 *   app.use('/api/superadmin', authenticateTenant, superadminRouter);
 *
 * Todos los endpoints verifican role === 'SUPERADMIN'.
 *
 * Refactor de estructura (21 octubre 2026, lote verde de archivos
 * monolíticos -- CLAUDE.md, auditoría de archivos >1000 líneas): este
 * archivo pasó de implementar ~45 endpoints directo (2.015 líneas) a ser
 * solo el router "padre" -- la lógica real vive en
 * `server/routes/superadmin/*.js`, un archivo por dominio, mismo patrón
 * ya establecido en el proyecto para otras rutas compuestas (ej.
 * `routes/saas/*.js`). Cero cambio de comportamiento: mismos paths,
 * mismos métodos HTTP, mismo shape de respuesta, misma gate de auth.
 *
 * La gate de auth (`requireSuperAdmin`) sigue viviendo acá, aplicada
 * ANTES de montar cualquier sub-router -- Express corre el middleware
 * del padre antes de delegar a cualquier router montado después, así que
 * los sub-routers heredan la protección sin tener que reaplicarla cada
 * uno (confirmado con test real, ver server/tests/superadminSplitAuth.test.js).
 */

const express = require('express');
const router = express.Router();

// ── Guard ────────────────────────────────────────────────────
const requireSuperAdmin = (req, res, next) => {
    if (req.tenant?.role !== 'SUPERADMIN') {
        return res.status(403).json({ error: 'Acceso denegado: solo SuperAdmin' });
    }

    // Bloquear bulk reset en producción a menos que ALLOW_BULK_RESET === 'true'
    if (req.path.includes('bulk-reset-passwords') &&
        process.env.NODE_ENV === 'production' &&
        process.env.ALLOW_BULK_RESET !== 'true') {
        return res.status(403).json({ error: 'El reseteo masivo de contraseñas está desactivado en producción' });
    }

    next();
};
router.use(requireSuperAdmin);

// ── Sub-routers por dominio (todos montados en '/' -- los paths no cambian) ──
router.use('/', require('./superadmin/overviewRoutes'));
router.use('/', require('./superadmin/authRoutes'));
router.use('/', require('./superadmin/billingRoutes'));
router.use('/', require('./superadmin/workersRoutes'));
router.use('/', require('./superadmin/partnersRoutes'));
router.use('/', require('./superadmin/connectorsRoutes'));
router.use('/', require('./superadmin/supportTicketsRoutes'));
router.use('/', require('./superadmin/engineApiKeysRoutes'));
router.use('/', require('./superadmin/jarvisRoutes'));
router.use('/', require('./superadmin/botsRoutes'));
router.use('/', require('./superadmin/accountsRoutes'));
router.use('/', require('./superadmin/platformAlertsRoutes'));

module.exports = router;

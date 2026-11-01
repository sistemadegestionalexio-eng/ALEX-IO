/**
 * server/routes/superadmin/jarvisRoutes.js
 *
 * Primer punto de conexión real de Jarvis (server/services/jarvisOrchestrator.js)
 * al producto -- entorno aislado de SuperAdmin, no toca ningún flujo de
 * cliente real (decisión del dueño, 1 nov 2026: probar ahí antes de
 * conectarlo a alexBrain.js o al dialer de voz, que sí afectan tráfico real).
 */
const express = require('express');
const router = express.Router();
const { safeError, logAdminAction } = require('./_shared');
const { runJarvis } = require('../../services/jarvisOrchestrator');

router.post('/jarvis/run', async (req, res) => {
    try {
        const { task } = req.body;
        if (!task || typeof task !== 'string' || !task.trim()) {
            return res.status(400).json({ error: 'Falta "task" (string) en el body' });
        }

        const result = await runJarvis(task.trim());
        await logAdminAction(req, 'jarvis_run', null, { task: task.trim().slice(0, 200), toolsUsed: result.toolsUsed || [] });

        if (result.error) return res.status(502).json({ error: result.error });
        res.json({ text: result.text, toolsUsed: result.toolsUsed || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

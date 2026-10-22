// server/routes/admin/moltbookRoutes.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- cola de aprobación del Agente de Moltbook.
// Montado dentro de adminRoutes.js, que ya aplica authenticateTenant +
// requireRole('SUPERADMIN') + el chequeo de Supabase antes de delegar
// acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// ==========================================
// COLA DE APROBACIÓN DEL AGENTE DE MOLTBOOK (solo SUPERADMIN)
// ==========================================
// 20 octubre 2026: el heartbeat autónomo (moltbookAgentService.js) solo
// REDACTA posts/comentarios en moltbook_agent_queue -- nunca los publica
// sin pasar por acá. Publicar contenido público siempre requiere permiso
// explícito; estos 2 endpoints son la única vía por la que ese contenido
// llega a publicarse de verdad en Moltbook.
router.get('/queue', async (req, res) => {
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        const items = await moltbookAgentService.listQueue();
        res.json({ success: true, items });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo leer la cola de Moltbook') });
    }
});

router.post('/queue/:id/resolve', async (req, res) => {
    const { action } = req.body || {};
    if (!['approve', 'reject'].includes(action)) {
        return res.status(400).json({ success: false, error: 'action debe ser "approve" o "reject"' });
    }
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        const result = await moltbookAgentService.resolveMoltbookQueueItem(
            req.params.id,
            action,
            req.tenant?.email || req.tenant?.id || null
        );
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ success: false, error: safeError(err, 'No se pudo resolver el ítem') });
    }
});

// 21 octubre 2026: el primer intento real de publicar dio 400 -- este
// diagnóstico (status/perfil/submolts reales de la cuenta) confirma la
// causa real sin adivinar. Nunca expone la key.
router.get('/diagnostics', async (req, res) => {
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        const result = await moltbookAgentService.runDiagnostics();
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo correr el diagnóstico de Moltbook') });
    }
});

// 21 octubre 2026: a pedido del dueño -- ver, por cada post donde ya
// publicamos, el hilo completo en vivo (nuestro comentario + los de
// otros bots), directo desde Moltbook. Solo lectura.
router.get('/post-comments', async (req, res) => {
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        const threads = await moltbookAgentService.getLiveCommentThreads();
        res.json({ success: true, threads });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudieron leer los hilos de comentarios') });
    }
});

// 21 octubre 2026: bloquear un autor de otro agente/bot marcado como ruido
// en "Ver hilos" (spam, prompt injection, comentarios de prueba sin
// contenido real). Nunca modera nada en Moltbook mismo -- solo filtra sus
// comentarios de nuestra vista y evita que discoverAndEngage() considere
// sus posts a futuro.
router.post('/blocked-authors', async (req, res) => {
    const { authorName, reason } = req.body || {};
    if (!authorName) {
        return res.status(400).json({ success: false, error: 'authorName es requerido' });
    }
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        const result = await moltbookAgentService.blockMoltbookAuthor(authorName, reason, req.tenant?.email || req.tenant?.id || null);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo bloquear al autor') });
    }
});

router.delete('/blocked-authors/:authorName', async (req, res) => {
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        await moltbookAgentService.unblockMoltbookAuthor(req.params.authorName);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo desbloquear al autor') });
    }
});

// 21 octubre 2026: botón manual para no esperar hasta 30 min al próximo
// ciclo del cron -- mismo criterio que /trigger-followup. Corre el
// heartbeat real dentro del proceso (búsqueda + redacción vía IA,
// nunca publica nada solo -- ver moltbookAgentService.js).
// 21 octubre 2026: con 10 búsquedas reales (5 de dolor de negocio + 5 de
// ingeniería de agentes) más varias llamadas de IA por candidato, un
// ciclo completo puede tardar más de los 20s que espera el botón del
// frontend -- confirmado con un timeout real del lado del navegador. En
// vez de aumentar el timeout (que solo pospone el mismo problema a
// medida que se agreguen más búsquedas), se dispara fire-and-forget:
// el request responde al toque, el ciclo real sigue corriendo en el
// proceso. withLock() ya evita que dos corridas se pisen si el dueño
// toca el botón dos veces seguido.
router.post('/run-now', async (req, res) => {
    try {
        const moltbookAgentService = require('../../services/moltbookAgentService');
        moltbookAgentService.runMoltbookHeartbeat().catch((err) =>
            console.error('[moltbook/run-now] el ciclo en segundo plano falló:', err.message)
        );
        res.json({
            success: true,
            note: 'Ciclo iniciado en segundo plano -- puede tardar hasta 1 minuto (10 búsquedas + varias llamadas de IA). Esperá un poco y tocá "Refrescar" para ver si aparecieron drafts nuevos.'
        });
    } catch (err) {
        console.error('[moltbook/run-now] falló:', err.message);
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo iniciar el heartbeat de Moltbook') });
    }
});

module.exports = router;

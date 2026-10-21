const express = require('express');
const router = express.Router();
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const crypto = require('crypto');
// SECURITY FIX (ISSUE-013): Import centralized supabaseAdmin instead of creating a new instance
// that would silently fall back to the anon key when SERVICE_ROLE_KEY is missing.
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('../services/supabaseClient');
const { authenticateTenant, requireRole } = require('../middleware/auth');
const axios = require('axios'); // for calling localhost endpoints if needed

// 20 agosto 2026 (auditoría STRIDE, Information Disclosure): la mayoría de
// los catch de este archivo devolvían err.message crudo -- mismo patrón ya
// corregido en superadmin.js/webchatRoutes.js/billingRoutes.js.
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// Ensure all routes are protected and only SUPERADMIN can access
router.use(authenticateTenant);
router.use(requireRole('SUPERADMIN'));

// Require Supabase
router.use((req, res, next) => {
    if (!isSupabaseEnabled) {
        return res.status(503).json({ error: 'Supabase is required for admin operations' });
    }
    if (!supabaseAdmin) {
        return res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY is required for admin operations' });
    }
    next();
});


// ==========================================
// SALUD DEL SISTEMA PARA EL PANEL (solo SUPERADMIN, vía JWT)
// ==========================================
// 20 agosto 2026: GET /health/ready (healthRoutes.js) quedó protegida por
// ADMIN_HEALTH_TOKEN (sección 113) -- un secreto de servidor pensado para
// monitoreo externo, que el dashboard de SuperAdmin (autenticado por JWT,
// no por ese token) nunca tuvo forma legítima de mandar. Confirmado en
// vivo (captura real del dueño): el panel "Errores / Salud" quedaba en
// blanco, 401 en los 3 requests. Nunca se debe exponer ADMIN_HEALTH_TOKEN
// al navegador -- la solución correcta es este endpoint espejo, protegido
// por el JWT+SUPERADMIN que ya exige este router entero, reusando la
// misma lógica de chequeos (buildHealthDetail) para no duplicarla.
router.get('/health', async (req, res) => {
    try {
        const { buildHealthDetail } = require('./healthRoutes');
        const { httpStatus, body } = await buildHealthDetail();
        res.status(httpStatus).json(body);
    } catch (err) {
        res.status(500).json({ error: 'Error al calcular salud del sistema', detail: err.message });
    }
});

// ==========================================
// DIAGNÓSTICO DE PROVEEDORES DE IA (solo SUPERADMIN)
// ==========================================
// 15 julio 2026: para confirmar en vivo si una API key de IA configurada
// en Render (ej. GEMINI_API_KEY tras rotarla) es realmente válida, sin
// que el valor de la key salga nunca del entorno de producción -- se
// prueba server-side y solo se devuelve ok/error, nunca la key.
// 17 julio 2026: extendido a los 4 proveedores (antes solo Gemini) --
// el dueño reportó haber cargado saldo en todas las cuentas, hacía falta
// una forma de confirmarlo de una sola vez contra las keys REALES de
// Render, sin depender de un .env local que puede estar desactualizado
// (mismo patrón de confusión ya visto antes en la sesión: key rotada en
// Render pero no en local).
// 17 julio 2026: la tarjeta de Claude en el dashboard aparecía en rojo
// pero SIN ningún texto de error -- confirmado real (captura del dueño).
// Causa probable: `err.response?.data?.error?.message || err.message`
// devuelve `undefined` (no '') en algún caso no contemplado (ej. axios
// rechaza con algo que no es un Error real, o `err.message` es una
// cadena vacía) -- React renderiza `undefined` como nada, no como texto
// "undefined", así que la tarjeta queda en blanco sin ninguna pista.
// Se centraliza la extracción en un helper con más niveles de fallback y
// un log real del lado del servidor para poder ver la causa cruda la
// próxima vez que pase, en vez de adivinar.
function extractErrorMessage(err, providerLabel) {
    const msg = err?.response?.data?.error?.message
        || (typeof err?.response?.data === 'string' ? err.response.data.slice(0, 300) : null)
        || err?.code
        || err?.message
        || 'Error desconocido (sin mensaje) -- ver logs del servidor';
    console.error(`[test-ai-providers] ${providerLabel} falló:`, err?.response?.status, msg, err?.stack?.split('\n')[0]);
    return msg;
}

router.get('/test-ai-providers', async (req, res) => {
    const results = {};

    const geminiKey = (process.env.GEMINI_API_KEY || process.env.GENAI_API_KEY || process.env.GOOGLE_API_KEY || '').replace(/['"]/g, '').trim();
    if (!geminiKey) {
        results.gemini = { ok: false, error: 'GEMINI_API_KEY no configurada' };
    } else {
        try {
            const r = await axios.post(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${geminiKey}`,
                // 23 jul 2026: thinkingBudget:0 desactiva el razonamiento de 3.5
                // Flash (ON por defecto) -- sin esto una respuesta simple tardaba
                // >8s y daba ECONNABORTED aunque la key y la cuota estén bien.
                { contents: [{ role: 'user', parts: [{ text: 'di ok' }] }], generationConfig: { thinkingConfig: { thinkingBudget: 0 } } },
                { timeout: 15000 }
            );
            const text = r.data.candidates?.[0]?.content?.parts?.[0]?.text;
            results.gemini = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- candidates: ${JSON.stringify(r.data.candidates)?.slice(0, 300)}` };
        } catch (err) {
            results.gemini = { ok: false, error: extractErrorMessage(err, 'Gemini') };
        }
    }

    const openaiKey = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
    if (!openaiKey) {
        results.openai = { ok: false, error: 'OPENAI_API_KEY no configurada' };
    } else {
        try {
            const r = await axios.post(
                'https://api.openai.com/v1/chat/completions',
                { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'di ok' }] },
                { headers: { Authorization: `Bearer ${openaiKey}` }, timeout: 8000 }
            );
            const text = r.data.choices?.[0]?.message?.content;
            results.openai = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- choices: ${JSON.stringify(r.data.choices)?.slice(0, 300)}` };
        } catch (err) {
            results.openai = { ok: false, error: extractErrorMessage(err, 'OpenAI') };
        }
    }

    const anthropicKey = (process.env.ANTHROPIC_API_KEY || '').trim();
    if (!anthropicKey) {
        results.claude = { ok: false, error: 'ANTHROPIC_API_KEY no configurada' };
    } else {
        try {
            const r = await axios.post(
                'https://api.anthropic.com/v1/messages',
                { model: 'claude-sonnet-5', max_tokens: 100, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: 'di ok' }] },
                { headers: { 'x-api-key': anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, timeout: 8000 }
            );
            const text = r.data.content?.[0]?.text;
            results.claude = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- stop_reason: ${r.data.stop_reason}, content: ${JSON.stringify(r.data.content)?.slice(0, 300)}` };
        } catch (err) {
            results.claude = { ok: false, error: extractErrorMessage(err, 'Claude') };
        }
    }

    const deepseekKey = (process.env.DEEPSEEK_API_KEY || '').trim();
    if (!deepseekKey) {
        // Nunca exponer valores -- solo nombres de variables, para detectar un typo real en Render
        // sin tener que pedir otra captura de pantalla (ver CLAUDE.md sección 52, addendum 4/5).
        const similarNames = Object.keys(process.env).filter(k => /deep\s*seek/i.test(k));
        results.deepseek = {
            ok: false,
            error: similarNames.length
                ? `DEEPSEEK_API_KEY no configurada -- pero sí existe(n) esta(s) variable(s) con nombre parecido: ${similarNames.join(', ')} (revisar mayúsculas/guion bajo exacto en Render)`
                : 'DEEPSEEK_API_KEY no configurada -- ninguna variable con "deepseek" en el nombre existe en este proceso'
        };
    } else {
        try {
            const r = await axios.post(
                'https://api.deepseek.com/v1/chat/completions',
                { model: 'deepseek-chat', messages: [{ role: 'user', content: 'di ok' }] },
                { headers: { Authorization: `Bearer ${deepseekKey}` }, timeout: 8000 }
            );
            const text = r.data.choices?.[0]?.message?.content;
            results.deepseek = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- choices: ${JSON.stringify(r.data.choices)?.slice(0, 300)}` };
        } catch (err) {
            results.deepseek = { ok: false, error: extractErrorMessage(err, 'DeepSeek') };
        }
    }

    // 17 agosto 2026: MiniMax nunca estaba en este diagnóstico -- el Smart
    // Router de alexBrain.js lo tenía disponible como proveedor pero el
    // routing viejo lo apagaba en la práctica salvo que Gemini también
    // estuviera sano (ver selectModel(), corregido el mismo día). Sin este
    // chequeo no había forma de confirmar desde Render si MINIMAX_API_KEY/
    // MINIMAX_GROUP_ID están configuradas de verdad, mismo patrón ya
    // aplicado a los otros 4 proveedores.
    const minimaxKey = (process.env.MINIMAX_API_KEY || '').trim();
    const minimaxGroupId = (process.env.MINIMAX_GROUP_ID || '').trim();
    if (!minimaxKey || !minimaxGroupId) {
        results.minimax = {
            ok: false,
            error: !minimaxKey && !minimaxGroupId
                ? 'MINIMAX_API_KEY y MINIMAX_GROUP_ID no configuradas'
                : !minimaxKey
                    ? 'MINIMAX_API_KEY no configurada'
                    : 'MINIMAX_GROUP_ID no configurada'
        };
    } else {
        try {
            const r = await axios.post(
                `https://api.minimax.chat/v1/text_generation/chat_completion_v2?GroupId=${minimaxGroupId}`,
                { model: 'abab6.5s-chat', messages: [{ role: 'user', content: 'di ok' }], max_tokens: 50 },
                { headers: { Authorization: `Bearer ${minimaxKey}`, 'Content-Type': 'application/json' }, timeout: 8000 }
            );
            const text = r.data.choices?.[0]?.message?.content;
            results.minimax = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- ${JSON.stringify(r.data).slice(0, 300)}` };
        } catch (err) {
            results.minimax = { ok: false, error: extractErrorMessage(err, 'MiniMax') };
        }
    }

    res.json({ success: true, results });
});

// ==========================================
// DIAGNÓSTICO DE VOZ (TTS) -- solo SUPERADMIN
// ==========================================
// 21 agosto 2026: el dueño reportó una conversación real donde el
// cliente mandó una nota de voz y el bot respondió solo texto -- el
// mecanismo real (ver alexBrain.js, LAYER "4. VOZ") es que OpenAI TTS
// se intenta primero, y si falla, alexBrain.js lo marca "muerto" en un
// circuit breaker propio (separado del de chat) por 1 HORA -- durante
// esa hora, TODOS los tenants con voz activada se degradan a solo-texto
// en silencio. Sin acceso a los logs de Render no había forma de
// confirmar si eso fue lo que pasó, así que se agrega este chequeo:
// primero mira si el breaker está actualmente en cooldown (barato, sin
// llamar a la API), y después hace una llamada REAL a OpenAI TTS (texto
// corto) para confirmar si la cuenta/key funcionan ahora mismo -- nunca
// expone la key.
router.get('/test-openai-tts', async (req, res) => {
    try {
        const alexBrain = require('../services/alexBrain');
        const circuitState = alexBrain.getTtsCircuitState();

        const openaiKey = (process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim();
        if (!openaiKey) {
            return res.json({ success: true, circuitState, liveTest: { ok: false, error: 'OPENAI_API_KEY no configurada' } });
        }

        try {
            const audioBuffer = await alexBrain.generateTTS('Hola, esto es una prueba de voz.', 'onyx');
            return res.json({
                success: true,
                circuitState,
                liveTest: { ok: true, audioBytes: audioBuffer.length }
            });
        } catch (err) {
            const msg = extractErrorMessage(err, 'OpenAI TTS');
            return res.json({ success: true, circuitState, liveTest: { ok: false, error: msg } });
        }
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// ==========================================
// CRÉDITOS DE IA (solo SUPERADMIN)
// ==========================================
// 21 agosto 2026: complementa el diagnóstico de arriba (que solo dice
// "funciona / no funciona") con una estimación real de cuánto saldo
// queda por proveedor, para distinguir "se acabó el crédito" de "la API
// está rota" -- ver server/services/aiCreditsService.js para el criterio
// completo (qué es real vs. estimado).
router.post('/ai-credits/load', async (req, res) => {
    const { provider, amountUsd, note } = req.body || {};
    try {
        const aiCreditsService = require('../services/aiCreditsService');
        const row = await aiCreditsService.recordCreditLoad({
            provider,
            amountUsd,
            note,
            loadedBy: req.tenant?.email || req.tenant?.id || null
        });
        res.json({ success: true, load: row });
    } catch (err) {
        res.status(400).json({ success: false, error: safeError(err, 'No se pudo registrar la carga') });
    }
});

router.get('/ai-credits/summary', async (req, res) => {
    try {
        const aiCreditsService = require('../services/aiCreditsService');
        const summary = await aiCreditsService.getCreditsSummary();
        res.json({ success: true, ...summary });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo calcular el resumen de créditos') });
    }
});

// ==========================================
// COLA DE APROBACIÓN DEL AGENTE DE MOLTBOOK (solo SUPERADMIN)
// ==========================================
// 20 octubre 2026: el heartbeat autónomo (moltbookAgentService.js) solo
// REDACTA posts/comentarios en moltbook_agent_queue -- nunca los publica
// sin pasar por acá. Publicar contenido público siempre requiere permiso
// explícito; estos 2 endpoints son la única vía por la que ese contenido
// llega a publicarse de verdad en Moltbook.
router.get('/moltbook/queue', async (req, res) => {
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
        const items = await moltbookAgentService.listQueue();
        res.json({ success: true, items });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo leer la cola de Moltbook') });
    }
});

router.post('/moltbook/queue/:id/resolve', async (req, res) => {
    const { action } = req.body || {};
    if (!['approve', 'reject'].includes(action)) {
        return res.status(400).json({ success: false, error: 'action debe ser "approve" o "reject"' });
    }
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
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
router.get('/moltbook/diagnostics', async (req, res) => {
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
        const result = await moltbookAgentService.runDiagnostics();
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo correr el diagnóstico de Moltbook') });
    }
});

// 21 octubre 2026: a pedido del dueño -- ver, por cada post donde ya
// publicamos, el hilo completo en vivo (nuestro comentario + los de
// otros bots), directo desde Moltbook. Solo lectura.
router.get('/moltbook/post-comments', async (req, res) => {
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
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
router.post('/moltbook/blocked-authors', async (req, res) => {
    const { authorName, reason } = req.body || {};
    if (!authorName) {
        return res.status(400).json({ success: false, error: 'authorName es requerido' });
    }
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
        const result = await moltbookAgentService.blockMoltbookAuthor(authorName, reason, req.tenant?.email || req.tenant?.id || null);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo bloquear al autor') });
    }
});

router.delete('/moltbook/blocked-authors/:authorName', async (req, res) => {
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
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
router.post('/moltbook/run-now', async (req, res) => {
    try {
        const moltbookAgentService = require('../services/moltbookAgentService');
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

// ==========================================
// DIAGNÓSTICO DE TELEGRAM (bot compartido, solo SUPERADMIN)
// ==========================================
// 23 julio 2026: confirmar en vivo si TELEGRAM_BOT_TOKEN está cargado en
// Render y si el webhook del bot compartido (@Alexio_saas_bot) sigue
// registrado -- sin exponer el token nunca. Usa getMe (valida el token +
// devuelve el username real) y getWebhookInfo (URL registrada, updates
// pendientes, último error si Telegram no pudo entregar un mensaje).
router.get('/test-telegram', async (req, res) => {
    const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!token) {
        return res.json({ success: true, result: { ok: false, error: 'TELEGRAM_BOT_TOKEN no configurada' } });
    }

    try {
        const meRes = await axios.get(`https://api.telegram.org/bot${token}/getMe`, { timeout: 8000 });
        if (!meRes.data?.ok) {
            return res.json({ success: true, result: { ok: false, error: 'Token inválido según Telegram (getMe falló)' } });
        }
        const botUsername = meRes.data.result?.username;

        const whRes = await axios.get(`https://api.telegram.org/bot${token}/getWebhookInfo`, { timeout: 8000 });
        const wh = whRes.data?.result || {};

        return res.json({
            success: true,
            result: {
                ok: true,
                botUsername,
                webhookUrl: wh.url || null,
                webhookRegistered: !!wh.url,
                pendingUpdateCount: wh.pending_update_count ?? 0,
                lastErrorMessage: wh.last_error_message || null,
                lastErrorDate: wh.last_error_date ? new Date(wh.last_error_date * 1000).toISOString() : null
            }
        });
    } catch (err) {
        console.error('[test-telegram] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: { ok: false, error: err?.response?.data?.description || err.message }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE DISCORD (solo SUPERADMIN)
// ==========================================
// 23 julio 2026: mismo patrón que test-telegram -- confirmar en vivo si
// DISCORD_BOT_TOKEN/DISCORD_PUBLIC_KEY están cargados en Render, sin
// exponerlos. A diferencia de Telegram, Discord no tiene un "webhook URL"
// registrado vía API -- la URL de interacciones se configura a mano en el
// Developer Portal, así que no hay nada que consultar del lado de esa
// parte; solo se puede confirmar que el bot token es válido (GET
// /users/@me) y que la public key para verificar firmas está presente.
router.get('/test-discord', async (req, res) => {
    const botToken = (process.env.DISCORD_BOT_TOKEN || '').trim();
    const publicKey = (process.env.DISCORD_PUBLIC_KEY || '').trim();

    if (!botToken) {
        return res.json({
            success: true,
            result: { ok: false, error: 'DISCORD_BOT_TOKEN no configurada', publicKeyConfigured: !!publicKey }
        });
    }

    try {
        const meRes = await axios.get('https://discord.com/api/v10/users/@me', {
            headers: { Authorization: `Bot ${botToken}` },
            timeout: 8000
        });
        return res.json({
            success: true,
            result: {
                ok: true,
                botUsername: `${meRes.data.username}${meRes.data.discriminator && meRes.data.discriminator !== '0' ? '#' + meRes.data.discriminator : ''}`,
                botId: meRes.data.id,
                publicKeyConfigured: !!publicKey
            }
        });
    } catch (err) {
        console.error('[test-discord] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: {
                ok: false,
                error: err?.response?.data?.message || err.message,
                publicKeyConfigured: !!publicKey
            }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE TELNYX (solo SUPERADMIN)
// ==========================================
// 31 julio 2026: mismo patrón que test-telegram/test-discord -- confirmar
// en vivo si TELNYX_API_KEY/TELNYX_PHONE_NUMBER/TELNYX_PUBLIC_KEY están
// cargados en Render y son válidos, sin exponerlos. Se reusa el mismo
// endpoint de solo-lectura que ya usa telnyxAdapter.js's healthCheck()
// (GET /v2/phone_numbers) -- ya confirmado como forma real de validar la
// key sin efectos secundarios.
router.get('/test-telnyx', async (req, res) => {
    const apiKey = (process.env.TELNYX_API_KEY || '').trim();
    const configuredPhone = (process.env.TELNYX_PHONE_NUMBER || '').trim();
    const publicKeyConfigured = !!(process.env.TELNYX_PUBLIC_KEY || '').trim();

    if (!apiKey) {
        return res.json({
            success: true,
            result: { ok: false, error: 'TELNYX_API_KEY no configurada', publicKeyConfigured }
        });
    }

    try {
        const phonesRes = await axios.get('https://api.telnyx.com/v2/phone_numbers', {
            headers: { Authorization: `Bearer ${apiKey}` },
            timeout: 8000
        });
        const numbers = (phonesRes.data?.data || []).map(p => p.phone_number);
        return res.json({
            success: true,
            result: {
                ok: true,
                numbersOnAccount: numbers,
                configuredPhoneNumber: configuredPhone || null,
                configuredPhoneMatchesAccount: configuredPhone ? numbers.includes(configuredPhone) : null,
                publicKeyConfigured
            }
        });
    } catch (err) {
        console.error('[test-telnyx] falló:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: {
                ok: false,
                error: err?.response?.data?.errors?.[0]?.detail || err.message,
                publicKeyConfigured
            }
        });
    }
});

// ==========================================
// DIAGNÓSTICO DE ZERNIO (solo SUPERADMIN)
// ==========================================
// 10 septiembre 2026: el dueño reportó un 500 real en
// POST /api/saas/zernio/oauth/start al tocar "CONECTAR" para Instagram --
// mismo patrón que test-telegram/test-discord/test-telnyx: en producción
// el mensaje que llega al navegador está deliberadamente genérico
// (safeError() en producción, ver zernioConnectAdmin.js), así que no hay
// forma de saber desde el cliente si el problema es ZERNIO_API_KEY
// ausente/inválida, la cuenta de Zernio sin verificar/sin saldo, o un
// error real del lado de Zernio. Se reusa ensureZernioProfile() -- el
// MISMO código que corre en producción para cualquier tenant real, contra
// un tenant diagnóstico fijo -- así se prueba la ruta real (incluida la
// llamada a POST /v1/profiles de Zernio) en vez de inventar un endpoint
// de prueba paralelo. Idempotente: solo crea el profile en Zernio la
// primera vez, después lo reusa (mismo comportamiento real para
// cualquier tenant que ya tenga un profile guardado).
router.get('/test-zernio', async (req, res) => {
    const { getZernioApiKey, ensureZernioProfile, getZernioAuthorizationUrl } = require('../utils/zernioConnect');
    const apiKey = getZernioApiKey();

    if (!apiKey) {
        return res.json({ success: true, result: { ok: false, error: 'ZERNIO_API_KEY no configurada' } });
    }

    const DIAGNOSTIC_TENANT_ID = 'system_diagnostic_zernio';
    const db = supabaseAdmin || supabase;
    let profileId;

    try {
        profileId = await ensureZernioProfile(db, DIAGNOSTIC_TENANT_ID);
    } catch (err) {
        const detail = err?.response?.data?.error || err?.response?.data?.message || err.message;
        console.error('[test-zernio] falló creando/leyendo el profile:', err?.response?.status, err?.response?.data || err.message);
        return res.json({
            success: true,
            result: { ok: false, step: 'ensureZernioProfile', error: detail, httpStatus: err?.response?.status || null }
        });
    }

    // 10 septiembre 2026: el paso anterior (profile) puede andar bien y el
    // problema real estar acá -- Zernio puede exigir habilitar cada
    // plataforma (WhatsApp/Instagram/Facebook) por separado en su propio
    // dashboard, aunque la API key en sí sea válida (ya confirmado por el
    // registro real del webhook). Se prueban las 3 para no adivinar cuál.
    const platformResults = {};
    for (const platform of ['whatsapp', 'instagram', 'facebook']) {
        try {
            const authUrl = await getZernioAuthorizationUrl({
                req, profileId, platform, state: 'diagnostic-state-no-usar'
            });
            platformResults[platform] = { ok: true, authUrlSample: authUrl.slice(0, 60) + '...' };
        } catch (err) {
            const detail = err?.response?.data?.error || err?.response?.data?.message || err.message;
            console.error(`[test-zernio] falló getZernioAuthorizationUrl(${platform}):`, err?.response?.status, err?.response?.data || err.message);
            platformResults[platform] = { ok: false, error: detail, httpStatus: err?.response?.status || null };
        }
    }

    return res.json({ success: true, result: { ok: true, profileId, platforms: platformResults } });
});

// ==========================================
// DISPARO MANUAL DEL AGENTE DE SEGUIMIENTO (solo SUPERADMIN)
// ==========================================
// 2 agosto 2026: el envío real por Baileys necesita el socket WebSocket
// vivo, que solo existe en memoria del proceso del servidor real -- un
// script local o un test aislado nunca lo tiene (confirmado en vivo,
// error real "Cannot create BaileysAdapter without socketMap"). Este
// endpoint corre processFollowUps() DENTRO del proceso real en vez de
// esperar el cron de 6hs, para poder probar un envío real sin esperar.
// Mismo criterio que test-telegram/test-discord/test-telnyx: solo
// SUPERADMIN, nunca expone secretos, corre contra producción real.
router.post('/trigger-followup', async (req, res) => {
    try {
        const { processFollowUps } = require('../services/followUpAgentService');
        await processFollowUps();
        res.json({
            success: true,
            note: 'Ciclo ejecutado. Revisar campaign_jobs / leads.last_followup_at para ver el resultado real.'
        });
    } catch (err) {
        console.error('[trigger-followup] falló:', err.message);
        res.status(500).json({ success: false, error: safeError(err) });
    }
});

// ==========================================
// WORKERS (RENDER SERVERS)
// ==========================================

router.get('/workers', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin.from('worker_capacity').select('*');
        if (error) throw error;
        res.json({ success: true, data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/workers', async (req, res) => {
    const { id, name, url, max_bots } = req.body;
    try {
        const { data, error } = await supabaseAdmin
            .from('workers')
            .insert([{ id, name, url, max_bots, status: 'active' }])
            .select();
        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/workers/:id', async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    try {
        const { data, error } = await supabaseAdmin
            .from('workers')
            .update({ status })
            .eq('id', id)
            .select();
        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// ==========================================
// TENANTS / CLIENTS
// ==========================================

// 17 julio 2026: sin llamadores en el frontend (confirmado con grep --
// el listado real de tenants usa GET /api/superadmin/tenants, distinto
// archivo). Tenía el mismo bug de columna que el PATCH de abajo
// (users.tenant_id no existe, users.id es la PK real) -- corregido para
// no ser una trampa si alguien lo cablea en el futuro, aunque hoy la
// tabla `tenants` está vacía y este endpoint siempre devolvería [].
router.get('/tenants', async (req, res) => {
    try {
        const { data: tenants, error: tErr } = await supabaseAdmin.from('tenants').select('*');
        if (tErr) throw tErr;

        const { data: users, error: uErr } = await supabaseAdmin.from('users').select('id, monthly_message_limit, campaign_credits_balance');
        if (uErr) throw uErr;

        const userMap = users.reduce((acc, u) => {
            acc[u.id] = u;
            return acc;
        }, {});

        const combined = tenants.map(t => ({
            ...t,
            monthly_message_limit: userMap[t.tenant_id]?.monthly_message_limit || 0,
            campaign_credits_balance: userMap[t.tenant_id]?.campaign_credits_balance || 0
        }));

        res.json({ success: true, data: combined });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/tenants/:tenantId', async (req, res) => {
    const { tenantId } = req.params;
    const { plan, worker_id, status, monthly_message_limit, campaign_credits_balance } = req.body;
    
    try {
        if (plan || worker_id || status) {
            const { error: tErr } = await supabaseAdmin.from('tenants')
                .update({ plan, worker_id, status })
                .eq('tenant_id', tenantId);
            if (tErr) throw tErr;
        }

        if (monthly_message_limit !== undefined || campaign_credits_balance !== undefined || plan !== undefined) {
            // 17 julio 2026: usaba .eq('tenant_id', tenantId) -- users no tiene
            // columna tenant_id, su PK es `id` (mismo id que tenantId acá). Esto
            // tiraba 42703 (column does not exist) siempre -- el cambio de plan
            // desde este modal (Editar Cliente, con Worker Asignado) nunca se
            // guardaba, aunque el frontend mostraba éxito (bug aparte, ver
            // client/src/api.js). set-plan (superadmin.js) ya usaba .eq('id', ...)
            // correctamente -- mismo patrón acá.
            const { error: uErr } = await supabaseAdmin.from('users')
                .update({ monthly_message_limit, campaign_credits_balance, plan })
                .eq('id', tenantId);
            if (uErr) throw uErr;
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.delete('/tenants/:tenantId', async (req, res) => {
    const { tenantId } = req.params;
    try {
        // 1. Delete child records first to avoid foreign key violations
        try { await supabaseAdmin.from('whatsapp_sessions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('bots').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('bot_configs').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('leads').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('campaigns').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('customer_memories').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('document_chunks').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('ai_usage_logs').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('partners').delete().eq('user_id', tenantId); } catch (e) {}
        
        // --- NEW CASCADING DELETES ---
        try { await supabaseAdmin.from('user_accessibility_profiles').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('conversation_analyses').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('support_tickets').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('telegram_sessions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('line_sessions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('connector_status').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('tenant_connector_permissions').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('appointment_booking_states').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('appointments').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('provider_notifications').delete().eq('tenant_id', tenantId); } catch (e) {}
        try { await supabaseAdmin.from('patient_attendance_history').delete().eq('tenant_id', tenantId); } catch (e) {}
        // -----------------------------
        
        // La tabla 'tenants' existe pero tiene 0 registros y no se usa
        try { await supabaseAdmin.from('tenants').delete().eq('tenant_id', tenantId); } catch (e) {}
        
        // 2. Delete parent user record last
        const { error: userError } = await supabaseAdmin.from('users').delete().eq('id', tenantId);
        if (userError) {
            console.error('[SuperAdmin] Failed to delete user row:', userError.message);
        }

        // 3. Delete the auth user
        const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(tenantId);
        if (authError) {
            console.warn('[SuperAdmin] Failed to delete auth user:', authError.message);
        }
        
        res.json({ success: true, message: 'Cliente eliminado correctamente' });
    } catch (err) {
        console.error('[SuperAdmin] Delete tenant error:', err.message);
        res.status(500).json({ error: safeError(err) });
    }
});

// ==========================================
// WHATSAPP SESSIONS (BOT STATUS)
// ==========================================

router.get('/sessions', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from('whatsapp_sessions')
            .select('*, tenants(nombre)')
            .order('last_seen', { ascending: false });
        if (error) throw error;
        res.json({ success: true, data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/reconnect/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    try {
        // If it's on this server, we can restart it. If it's on another, we should ideally forward the request.
        // For now, since we're in early v5, we'll assume it's handled locally or the dashboard handles the URL.
        const { restartSaasInstance } = require('../services/whatsappSaas');
        if (restartSaasInstance) {
            await restartSaasInstance(instanceId);
            res.json({ success: true, message: 'Reconnection triggered locally' });
        } else {
            res.status(404).json({ error: 'Local restart not available' });
        }
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// ==========================================
// AI COSTS & CAMPAIGNS
// ==========================================

router.get('/ai-costs', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from('ai_costs')
            .select('tenant_id, provider, tokens, cost_usd, tenants(nombre, plan)');
        if (error) throw error;

        // Aggregate by tenant
        const aggregated = {};
        data.forEach(row => {
            const tId = row.tenant_id;
            if (!aggregated[tId]) {
                aggregated[tId] = {
                    tenant_id: tId,
                    nombre: row.tenants?.nombre || 'Desconocido',
                    plan: row.tenants?.plan || 'FREE',
                    provider: row.provider,
                    tokens: 0,
                    cost_usd: 0
                };
            }
            aggregated[tId].tokens += row.tokens || 0;
            aggregated[tId].cost_usd += parseFloat(row.cost_usd || 0);
        });

        res.json({ success: true, data: Object.values(aggregated) });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.get('/campaigns', async (req, res) => {
    try {
        const { data: campaigns, error: campaignsError } = await supabaseAdmin
            .from('campaigns')
            .select('*')
            .order('created_at', { ascending: false });
        if (campaignsError) throw campaignsError;

        // Fetch users to map names in memory
        const { data: users } = await supabaseAdmin
            .from('users')
            .select('id, full_name, company_name');

        const tenantMap = {};
        if (users) {
            users.forEach(u => {
                tenantMap[u.id] = u.full_name || u.company_name || 'Sin nombre';
            });
        }

        const data = (campaigns || []).map(c => ({
            ...c,
            tenants: c.tenant_id ? { nombre: tenantMap[c.tenant_id] || 'Sin nombre' } : null
        }));

        res.json({ success: true, data });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.patch('/campaigns/:id', async (req, res) => {
    const { id } = req.params;
    const { status } = req.body; // 'approved' | 'blocked'
    try {
        const { data, error } = await supabaseAdmin
            .from('campaigns')
            .update({ status })
            .eq('id', id)
            .select();
        if (error) throw error;
        res.json({ success: true, data: data[0] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// ==========================================
// DIAGNÓSTICO DE SYNC CRM EXTERNO (solo SUPERADMIN)
// ==========================================
// 18 julio 2026: para confirmar en vivo si el token de HubSpot/GHL que un
// tenant guardó desde el dashboard realmente funciona contra la API real
// (no solo que se haya guardado bien encriptado) -- crea/actualiza un
// contacto de PRUEBA claramente marcado (nombre "ALEX IO TEST -- Borrar",
// teléfono ficticio) para que el dueño lo pueda encontrar y borrar
// después. El token nunca sale de este endpoint ni se loguea.
router.post('/test-crm-sync', async (req, res) => {
    const { instanceId } = req.body || {};
    if (!instanceId) return res.status(400).json({ error: 'instanceId es requerido' });

    try {
        const { data: session, error: sessErr } = await supabaseAdmin
            .from('whatsapp_sessions')
            .select('credentials_encrypted')
            .eq('instance_id', instanceId)
            .maybeSingle();

        if (sessErr || !session) return res.status(404).json({ error: 'Instancia no encontrada' });
        if (!session.credentials_encrypted) {
            return res.json({ hubspot: { ok: false, error: 'Sin credenciales guardadas para esta instancia' }, ghl: { ok: false, error: 'Sin credenciales guardadas para esta instancia' } });
        }

        const { decrypt } = require('../utils/encryptionHelper');
        let creds;
        try {
            creds = JSON.parse(decrypt(session.credentials_encrypted));
        } catch (e) {
            return res.status(500).json({ error: `No se pudo desencriptar las credenciales: ${e.message}` });
        }

        const testPhone = '549110000' + String(Math.floor(1000 + Math.random() * 9000));
        const testLead = { name: 'ALEX IO TEST -- Borrar', email: null, temperature: 'WARM', summary: `Contacto de prueba generado por el diagnóstico de conector, ${new Date().toISOString()}. Podés borrar este contacto sin problema.` };

        const results = {};

        if (creds.hubspotAccessToken) {
            try {
                const HubspotService = require('../services/hubspotService');
                const contactId = await HubspotService.syncContact(testPhone, testLead, creds.hubspotAccessToken);
                results.hubspot = contactId
                    ? { ok: true, contactId, phone: testPhone }
                    : { ok: false, error: 'syncContact devolvió null -- token inválido o error de API (ver logs del servidor)' };
            } catch (e) {
                results.hubspot = { ok: false, error: e.response?.data?.message || e.message };
            }
        } else {
            results.hubspot = { ok: false, error: 'Sin token de HubSpot configurado para esta instancia' };
        }

        if (creds.ghlAccessToken) {
            try {
                const GoHighLevelServiceV2 = require('../services/goHighLevelServiceV2');
                const result = await GoHighLevelServiceV2.syncContact(testPhone, testLead, creds);
                results.ghl = result
                    ? { ok: true, phone: testPhone, contactId: result.contactId, version: 'v2' }
                    : { ok: false, error: 'syncContact devolvió null -- token inválido/vencido o error de API (ver logs del servidor)', version: 'v2' };
            } catch (e) {
                results.ghl = { ok: false, error: e.response?.data?.message || e.message, version: 'v2' };
            }
        } else if (creds.ghlApiKey) {
            try {
                const GoHighLevelService = require('../services/goHighLevelService');
                await GoHighLevelService.syncContact(testPhone, testLead, creds.ghlApiKey);
                results.ghl = { ok: true, phone: testPhone, version: 'v1' };
            } catch (e) {
                results.ghl = { ok: false, error: e.response?.data?.message || e.message, version: 'v1' };
            }
        } else {
            results.ghl = { ok: false, error: 'Sin conexión de GoHighLevel configurada para esta instancia (ni v1 ni v2)' };
        }

        res.json(results);
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

// ── Diagnóstico + reparación del webhook de Meta (25 jul 2026) ──────────────
// El panel de webhooks de Meta puede quedar inaccesible por permisos de la
// cuenta/Business. Esta ruta consulta y (re)suscribe el webhook a nivel de
// APP directamente por la Graph API, usando el app access token
// (`{app_id}|{app_secret}`) -- no depende del panel. SUPERADMIN-only (ya
// gateado por el mount de /api/admin).
// 29 agosto 2026: registro del webhook de Zernio -- a diferencia de Meta
// (donde uno se suscribe por objeto/página), Zernio tiene un único webhook
// por cuenta (POST/PUT /v1/webhooks/settings) que recibe eventos de TODAS
// las plataformas conectadas (WhatsApp/Instagram/Facebook). Idempotente:
// si ya existe un webhook apuntando a nuestra URL, lo actualiza (PUT) en
// vez de crear uno duplicado -- re-ejecutable sin efectos secundarios,
// mismo criterio que meta-webhook-fix.
router.post('/zernio-webhook-register', async (req, res) => {
    const apiKey = (process.env.ZERNIO_API_KEY || '').replace(/['"]/g, '').trim();
    const secret = (process.env.ZERNIO_WEBHOOK_SECRET || '').replace(/['"]/g, '').trim();
    const BASE = (process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com').replace(/\/+$/, '');
    const ZERNIO_API_BASE = 'https://zernio.com/api/v1';
    const callbackUrl = `${BASE}/api/webhooks/zernio`;

    if (!apiKey) {
        return res.status(500).json({ error: 'ZERNIO_API_KEY no configurada en el servidor' });
    }
    if (!secret) {
        return res.status(500).json({ error: 'ZERNIO_WEBHOOK_SECRET no configurada en el servidor (hace falta para registrar el webhook)' });
    }

    const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
    const out = { callbackUrl };

    try {
        const listRes = await axios.get(`${ZERNIO_API_BASE}/webhooks/settings`, { headers, timeout: 15000 });
        const existing = (listRes.data?.webhooks || []).find(w => w.url === callbackUrl);
        out.existing = existing ? { _id: existing._id, isActive: existing.isActive, events: existing.events } : null;

        const payload = {
            name: 'ALEX IO - mensajes',
            url: callbackUrl,
            secret,
            events: ['message.received'],
            isActive: true
        };

        let result;
        if (existing) {
            const putRes = await axios.put(`${ZERNIO_API_BASE}/webhooks/settings`, { _id: existing._id, ...payload }, { headers, timeout: 15000 });
            result = { action: 'updated', webhook: putRes.data?.webhook };
        } else {
            const postRes = await axios.post(`${ZERNIO_API_BASE}/webhooks/settings`, payload, { headers, timeout: 15000 });
            result = { action: 'created', webhook: postRes.data?.webhook };
        }

        out.result = result;
        console.log(`[ZERNIO-WEBHOOK-REGISTER] ✅ ${result.action} -- ${callbackUrl}`);
        res.json({ success: true, ...out });
    } catch (err) {
        const detail = err.response?.data?.error || err.response?.data?.message || err.message;
        console.error('[ZERNIO-WEBHOOK-REGISTER] Error:', detail);
        res.status(502).json({ error: 'Error registrando el webhook en Zernio', detail: safeError(err, detail), ...out });
    }
});

router.post('/meta-webhook-fix', async (req, res) => {
    const APP_ID = (process.env.META_APP_ID || process.env.FB_APP_ID || '').replace(/['"]/g, '').trim();
    const APP_SECRET = (process.env.META_APP_SECRET || process.env.FB_APP_SECRET || '').replace(/['"]/g, '').trim();
    const VERIFY_TOKEN = (process.env.META_VERIFY_TOKEN || process.env.FB_VERIFY_TOKEN || '').replace(/['"]/g, '').trim();
    const BASE = (process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com').replace(/\/+$/, '');
    const V = 'v19.0';
    const out = { appId: APP_ID ? APP_ID.slice(0, 6) + '…' : null, steps: [] };

    if (!APP_ID || !APP_SECRET) {
        return res.status(500).json({ error: 'META_APP_ID o META_APP_SECRET no configurados' });
    }
    if (!VERIFY_TOKEN) {
        return res.status(500).json({ error: 'META_VERIFY_TOKEN no configurado (hace falta para registrar el webhook)' });
    }
    const appToken = `${APP_ID}|${APP_SECRET}`;

    // Config por objeto: page (Messenger) e instagram
    const targets = [
        { object: 'page',      callback: `${BASE}/api/webhooks/messenger`, fields: 'messages,messaging_postbacks,message_reactions' },
        { object: 'instagram', callback: `${BASE}/api/webhooks/instagram`, fields: 'messages,messaging_postbacks' }
    ];

    try {
        // 1. Estado actual
        try {
            const cur = await axios.get(`https://graph.facebook.com/${V}/${APP_ID}/subscriptions`, {
                params: { access_token: appToken }, timeout: 10000
            });
            out.current = (cur.data.data || []).map(s => ({ object: s.object, callback_url: s.callback_url, active: s.active, fields: (s.fields || []).map(f => f.name || f) }));
        } catch (e) {
            out.currentError = e.response?.data?.error?.message || e.message;
        }

        // 2. (Re)suscribir cada objeto
        out.applied = [];
        for (const t of targets) {
            try {
                const r = await axios.post(`https://graph.facebook.com/${V}/${APP_ID}/subscriptions`, null, {
                    params: {
                        object: t.object,
                        callback_url: t.callback,
                        verify_token: VERIFY_TOKEN,
                        fields: t.fields,
                        access_token: appToken
                    },
                    timeout: 15000
                });
                out.applied.push({ object: t.object, callback: t.callback, ok: r.data?.success === true, raw: r.data });
            } catch (e) {
                out.applied.push({ object: t.object, callback: t.callback, ok: false, error: e.response?.data?.error?.message || e.message });
            }
        }

        // 3. Re-suscribir cada página guardada a su app (page-level)
        out.pages = [];
        try {
            const { decrypt } = require('../utils/encryptionHelper');
            const { data: sessions } = await supabaseAdmin
                .from('whatsapp_sessions')
                .select('external_mapping_key, credentials_encrypted, provider')
                .eq('provider', 'messenger');
            for (const s of (sessions || [])) {
                let pageToken = null;
                try { pageToken = JSON.parse(decrypt(s.credentials_encrypted)).pageAccessToken; } catch (e) {}
                if (!pageToken) { out.pages.push({ page: s.external_mapping_key, ok: false, error: 'no page token' }); continue; }
                try {
                    const pr = await axios.post(`https://graph.facebook.com/${V}/${s.external_mapping_key}/subscribed_apps`, null, {
                        params: { access_token: pageToken, subscribed_fields: 'messages,messaging_postbacks,message_reactions' }, timeout: 10000
                    });
                    out.pages.push({ page: s.external_mapping_key, ok: pr.data?.success === true });
                } catch (e) {
                    out.pages.push({ page: s.external_mapping_key, ok: false, error: e.response?.data?.error?.message || e.message });
                }
            }
        } catch (e) {
            out.pagesError = e.message;
        }

        res.json({ success: true, result: out });
    } catch (err) {
        res.status(500).json({ error: safeError(err), result: out });
    }
});

// ==========================================
// DIAGNÓSTICO DE DEEP LINKS DE CANALES (solo SUPERADMIN) -- 29 julio 2026
// ==========================================
// Un token de Telegram real (formato uuid_hex) dejó de verificar en
// producción -- en vez de seguir adivinando por qué (secreto rotado
// entre generación y verificación, JWT_SECRET distinto entre los 2
// workers de Render, un enlace viejo guardado, etc.), este endpoint
// corre create+verify DENTRO del mismo proceso que atiende el webhook
// real, así que confirma con evidencia real y en vivo si el problema es
// de auto-consistencia del proceso actual o si es un token realmente
// desactualizado. Nunca expone el secreto en sí.
router.get('/test-channel-token', async (req, res) => {
    const { createChannelStartToken, verifyChannelStartToken } = require('../utils/channelLinkToken');
    const { token, channel = 'telegram', tenantId } = req.query;
    const out = {};

    // Ronda 1: generar un token AHORA MISMO en este proceso y verificarlo
    // de inmediato -- si esto falla, el bug es de auto-consistencia
    // interna (create y verify usando secretos distintos dentro del
    // MISMO request), no de un secreto rotado entre momentos distintos.
    try {
        const testTenantId = tenantId || req.tenant.id;
        const freshToken = createChannelStartToken({ tenantId: testTenantId, channel });
        const freshVerified = verifyChannelStartToken(freshToken, channel);
        out.selfConsistencyCheck = {
            generated: freshToken,
            verified: freshVerified,
            ok: !!freshVerified && freshVerified.tenantId === testTenantId
        };
    } catch (err) {
        out.selfConsistencyCheck = { error: safeError(err) };
    }

    // Ronda 2: si se pasó un token real (ej. el que un cliente pegó en
    // Telegram), verificarlo contra el secreto REAL de este proceso, en
    // vivo -- sin necesitar que el cliente mande otro mensaje real.
    if (token) {
        try {
            const verified = verifyChannelStartToken(token, channel);
            out.tokenCheck = {
                token,
                verified,
                ok: !!verified
            };
        } catch (err) {
            out.tokenCheck = { token, error: safeError(err) };
        }
    }

    out.hostname = require('os').hostname();
    res.json({ success: true, result: out });
});

// ==========================================
// TEST DE ESTRÉS DIARIO -- historial + disparo manual (solo SUPERADMIN)
// ==========================================
// 17 agosto 2026: pedido explícito del dueño para tener visibilidad de
// tendencia (latencia/alucinación/frustración) a medida que crece la base
// de clientes, no solo un chequeo puntual manual -- ver
// services/dailyStressTestService.js y el cron diario en
// lifecycle/backgroundJobs.js (4am, solo instancia primaria).
// 1 sep 2026 -- Etapa 5 del pipeline multi-LLM del Prompt Wizard: listado
// mínimo de corridas registradas en prompt_pipeline_runs, para poder
// auditar sesgo de proveedor (ej. "¿un proveedor específico nunca aporta
// hallazgos útiles?") sin tener que entrar directo a Supabase. Mismo
// patrón que daily-stress-test-history, justo abajo.
router.get('/prompt-pipeline-runs', async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 30, 90);
        const { data, error } = await supabase
            .from('prompt_pipeline_runs')
            .select('id, tenant_id, instance_id, draft_provider, critique_attempted, critique_unavailable, synthesis_provider, retried, final_status, created_at')
            .order('created_at', { ascending: false })
            .limit(limit);
        if (error) throw error;
        res.json({ success: true, results: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'Error leyendo historial del pipeline de prompts') });
    }
});

router.get('/daily-stress-test-history', async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 30, 90);
        const { data, error } = await supabase
            .from('daily_stress_test_results')
            .select('*')
            .order('run_at', { ascending: false })
            .limit(limit);
        if (error) throw error;
        res.json({ success: true, results: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'Error leyendo historial') });
    }
});

// Disparo manual -- para confirmar que el test corre bien sin esperar al
// cron de las 4am (mismo patrón que "Chequear ahora" de los proveedores
// de IA/conectores).
router.post('/daily-stress-test-run-now', async (req, res) => {
    try {
        const { runDailyStressTest } = require('../services/dailyStressTestService');
        const result = await runDailyStressTest();
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'Error corriendo el test') });
    }
});

// 21 octubre 2026: a quién avisar si algo se rompe (test diario,
// auditoría de Moltbook) -- editable acá, sin tocar SUPERADMIN_EMAILS
// (ese env var sigue controlando el ROL de SuperAdmin, sensible, no
// autoeditable desde la UI). Ver services/alertRecipientsService.js.
router.get('/alert-recipients', async (req, res) => {
    try {
        const { getAlertRecipients } = require('../services/alertRecipientsService');
        const emails = await getAlertRecipients();
        res.json({ success: true, emails });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'No se pudieron leer los destinatarios') });
    }
});

router.post('/alert-recipients', async (req, res) => {
    const { email } = req.body || {};
    try {
        const { addAlertRecipient } = require('../services/alertRecipientsService');
        const result = await addAlertRecipient(email, req.tenant?.email || req.tenant?.id || null);
        res.json({ success: true, result });
    } catch (err) {
        res.status(400).json({ error: safeError(err, 'No se pudo agregar el destinatario') });
    }
});

router.delete('/alert-recipients/:email', async (req, res) => {
    try {
        const { removeAlertRecipient } = require('../services/alertRecipientsService');
        await removeAlertRecipient(req.params.email);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'No se pudo quitar el destinatario') });
    }
});

// Mismo helper de auditoría que superadmin.js's logAdminAction() -- no
// exportado desde ahí, así que se replica acá (3 líneas) en vez de crear
// un módulo compartido solo para esto.
async function logAdminAction(req, action, targetTenantId = null, metadata = {}) {
    try {
        const adminEmail = req.tenant?.email || req.auth?.email || 'unknown_admin';
        await supabaseAdmin.from('admin_audit_logs').insert({
            admin_email: adminEmail, action,
            target_tenant_id: targetTenantId ? String(targetTenantId) : null,
            metadata, created_at: new Date().toISOString()
        });
    } catch (e) {
        console.error('[AdminRoutes] Audit log failed:', e.message);
    }
}

// ============================================================
// MATERIALES DE MARKETING PARA PARTNERS (11 sep 2026)
// ============================================================
// Catálogo de imágenes de oferta que SOLO el SuperAdmin sube (decisión
// explícita del dueño -- control de marca, no cada partner por su cuenta).
// Cada partner las ve desde su dashboard (GET /api/partners/marketing-assets)
// con SU propio link ya insertado en el texto para copiar -- esto no toca
// el motor de atribución (referral_code), que ya funciona sin cambios.
router.get('/marketing-assets', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from('marketing_assets')
            .select('*')
            .order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ assets: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/marketing-assets', upload.single('image'), async (req, res) => {
    try {
        const { title, captionTemplate } = req.body || {};
        if (!title || !captionTemplate) {
            return res.status(400).json({ error: 'title y captionTemplate son requeridos' });
        }
        if (!req.file) return res.status(400).json({ error: 'No se envió una imagen' });

        const fileExt = req.file.originalname.split('.').pop();
        const filePath = `marketing/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${fileExt}`;

        await supabaseAdmin.storage.createBucket('media', { public: true }).catch(() => {});
        const { error: uploadErr } = await supabaseAdmin.storage
            .from('media')
            .upload(filePath, req.file.buffer, { contentType: req.file.mimetype, upsert: true });
        if (uploadErr) throw uploadErr;

        const { data: { publicUrl } } = supabaseAdmin.storage.from('media').getPublicUrl(filePath);

        const { data: inserted, error: insertErr } = await supabaseAdmin
            .from('marketing_assets')
            .insert({ title, image_url: publicUrl, caption_template: captionTemplate, created_by: req.tenant?.email || null })
            .select('*')
            .single();
        if (insertErr) throw insertErr;

        await logAdminAction(req, 'create_marketing_asset', null, { title, assetId: inserted.id });
        res.json({ success: true, asset: inserted });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'No se pudo subir la imagen') });
    }
});

router.patch('/marketing-assets/:id', async (req, res) => {
    try {
        const { title, captionTemplate, active } = req.body || {};
        const patch = {};
        if (title !== undefined) patch.title = title;
        if (captionTemplate !== undefined) patch.caption_template = captionTemplate;
        if (active !== undefined) patch.active = !!active;

        const { error } = await supabaseAdmin.from('marketing_assets').update(patch).eq('id', req.params.id);
        if (error) throw error;

        await logAdminAction(req, 'update_marketing_asset', null, { assetId: req.params.id, patch });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.delete('/marketing-assets/:id', async (req, res) => {
    try {
        const { error } = await supabaseAdmin.from('marketing_assets').delete().eq('id', req.params.id);
        if (error) throw error;
        await logAdminAction(req, 'delete_marketing_asset', null, { assetId: req.params.id });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;

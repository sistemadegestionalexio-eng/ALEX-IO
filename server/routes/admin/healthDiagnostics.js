// server/routes/admin/healthDiagnostics.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- diagnósticos de salud del sistema, proveedores de
// IA, créditos de IA, y los disparos manuales de los jobs de fondo.
// Montado dentro de adminRoutes.js, que ya aplica authenticateTenant +
// requireRole('SUPERADMIN') + el chequeo de Supabase antes de delegar
// acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();
const axios = require('axios');
const { supabase, supabaseAdmin } = require('../../services/supabaseClient');
const { MODELS } = require('../../config/aiModels');

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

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
        const { buildHealthDetail } = require('../healthRoutes');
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
            // 23 dic 2026: Chat Completions -> Responses API.
            const r = await axios.post(
                'https://api.openai.com/v1/responses',
                { model: MODELS.OPENAI_CHAT, input: [{ role: 'user', content: 'di ok' }] },
                { headers: { Authorization: `Bearer ${openaiKey}` }, timeout: 8000 }
            );
            const text = r.data.output_text;
            results.openai = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- output: ${JSON.stringify(r.data.output)?.slice(0, 300)}` };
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

    // 12 dic 2026: OpenRouter ya es la red de contención final de ambas
    // cascadas de IA (ver config/aiModels.js FALLBACK_CHAINS y
    // CHAT_CASCADE_PRIORITY) desde que se agregó, pero nunca se sumó acá --
    // el dueño no tenía forma de confirmar desde el panel si
    // OPENROUTER_API_KEY está configurada y responde, solo lo veía fallar
    // en producción si las otras 3 cascadas fallaban primero. Mismo patrón
    // y mismo endpoint real (openrouter.ai/api/v1/chat/completions,
    // 'openrouter/auto') que usa callOpenRouter() en llmProviderCaller.js.
    const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
    if (!openrouterKey) {
        results.openrouter = { ok: false, error: 'OPENROUTER_API_KEY no configurada' };
    } else {
        try {
            const r = await axios.post(
                'https://openrouter.ai/api/v1/chat/completions',
                { model: 'openrouter/auto', messages: [{ role: 'user', content: 'di ok' }] },
                { headers: { Authorization: `Bearer ${openrouterKey}`, 'HTTP-Referer': 'https://alexio.online', 'X-Title': 'ALEX IO' }, timeout: 8000 }
            );
            const text = r.data.choices?.[0]?.message?.content;
            results.openrouter = text
                ? { ok: true, sample: text }
                : { ok: false, error: `Respuesta 200 sin texto -- choices: ${JSON.stringify(r.data.choices)?.slice(0, 300)}` };
        } catch (err) {
            results.openrouter = { ok: false, error: extractErrorMessage(err, 'OpenRouter') };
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
        const alexBrain = require('../../services/alexBrain');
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
        const aiCreditsService = require('../../services/aiCreditsService');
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
        const aiCreditsService = require('../../services/aiCreditsService');
        const summary = await aiCreditsService.getCreditsSummary();
        res.json({ success: true, ...summary });
    } catch (err) {
        res.status(500).json({ success: false, error: safeError(err, 'No se pudo calcular el resumen de créditos') });
    }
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
        const { processFollowUps } = require('../../services/followUpAgentService');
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
        const { runDailyStressTest } = require('../../services/dailyStressTestService');
        const result = await runDailyStressTest();
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'Error corriendo el test') });
    }
});

module.exports = router;

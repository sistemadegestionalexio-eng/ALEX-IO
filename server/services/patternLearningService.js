/**
 * server/services/patternLearningService.js
 *
 * "ALEX IO aprende de las respuestas de los clientes" -- lee los
 * `response_outcomes` acumulados (responseFeedbackService.js) y sintetiza
 * `learned_patterns` por bot con IA (única parte de todo este sistema que
 * usa IA -- la clasificación por mensaje es 100% determinística).
 *
 * Mismo patrón arquitectónico que promptRefinementService.js: polling +
 * lock distribuido por Redis (el server puede correr en 2+ droplets, ver
 * CLAUDE.md sección 55), sin toggle de feature -- corre para TODOS los
 * bots con suficiente volumen, siempre, a pedido explícito del dueño.
 */

const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { createNotification } = require('./notificationService');
const { MODELS } = require('../config/aiModels');

const GEMINI_KEY = (process.env.GEMINI_API_KEY || '').trim();
const OPENAI_KEY = (process.env.OPENAI_API_KEY || '').trim();
const db = () => supabaseAdmin || supabase;

const RULES = {
    LOOKBACK_DAYS: 7,
    RECHECK_COOLDOWN_HOURS: 6,
    MIN_OUTCOMES: 15,
    MAX_ACTIVE_PATTERNS: 10
};

/** Bots con >= RULES.MIN_OUTCOMES outcomes en los últimos RULES.LOOKBACK_DAYS días, sin re-chequear antes de tiempo. */
async function getEligibleBots() {
    const since = new Date(Date.now() - RULES.LOOKBACK_DAYS * 86400000).toISOString();

    const { data: outcomes, error } = await db()
        .from('response_outcomes')
        .select('tenant_id, instance_id')
        .gte('created_at', since);

    if (error) {
        console.error('[PatternLearning] Error leyendo response_outcomes:', error.message);
        return [];
    }

    const counts = new Map(); // instance_id -> { tenantId, count }
    for (const row of outcomes || []) {
        const key = row.instance_id;
        const entry = counts.get(key) || { tenantId: row.tenant_id, count: 0 };
        entry.count += 1;
        counts.set(key, entry);
    }

    const candidateIds = [...counts.entries()].filter(([, v]) => v.count >= RULES.MIN_OUTCOMES).map(([id]) => id);
    if (candidateIds.length === 0) return [];

    const { data: configs } = await db()
        .from('bot_configs')
        .select('instance_id, last_pattern_learning_check_at')
        .in('instance_id', candidateIds);

    const cutoff = Date.now() - RULES.RECHECK_COOLDOWN_HOURS * 3600000;
    const configByInstance = new Map((configs || []).map(c => [c.instance_id, c]));

    return candidateIds
        .filter(id => {
            const cfg = configByInstance.get(id);
            return !cfg?.last_pattern_learning_check_at || new Date(cfg.last_pattern_learning_check_at).getTime() < cutoff;
        })
        .map(id => ({ instanceId: id, tenantId: counts.get(id).tenantId }));
}

async function markChecked(instanceId) {
    await db().from('bot_configs').update({ last_pattern_learning_check_at: new Date().toISOString() }).eq('instance_id', instanceId);
}

/**
 * Sintetiza patrones a partir de los outcomes reales de un bot. Gemini
 * primero (mismo modelo que ya usa todo el proyecto,
 * `gemini-3.5-flash` -- ver alexBrain.js/conversationAnalysisService.js),
 * con fallback real a OpenAI si falla -- mismo criterio de resiliencia ya
 * aplicado en todo el resto de esta sesión (nunca un solo proveedor sin
 * respaldo).
 */
async function synthesizePatterns({ outcomes }) {
    if (!GEMINI_KEY && !OPENAI_KEY) {
        console.warn('[PatternLearning] Ni GEMINI_API_KEY ni OPENAI_API_KEY configuradas, no se puede sintetizar. Saltando.');
        return [];
    }

    const sample = outcomes.map(o =>
        `- [${o.outcome}] Bot: "${o.bot_message_summary || ''}" -> Cliente: "${o.customer_reaction_summary || ''}" (contexto: ${o.context_type || 'n/a'}, tiempo de respuesta: ${o.response_time_seconds ?? '?'}s)`
    ).join('\n');

    const systemPrompt = `Sos un analista de conversaciones de ventas/soporte por WhatsApp. Te paso una lista de pares (mensaje del bot -> reacción real del cliente) ya clasificados por outcome. Tu tarea es identificar patrones REALES y accionables -- no inventes nada que no esté respaldado por al menos 2-3 ejemplos de la lista.

Para cada patrón que encuentres, indicá:
- pattern_type: "winning_tactic" (algo que el bot hizo y generó buena reacción), "losing_tactic" (algo que generó abandono/frustración), "objection_rebuttal" (una forma de responder a una objeción que funcionó), o "engagement_hook" (un tipo de pregunta/mensaje que generó respuesta rápida y positiva)
- description: UNA frase corta en español, accionable, tipo instrucción para el bot (ej: "Cuando el cliente pregunta por precio, ofrecer comparar con la competencia genera más respuestas positivas")
- context_type: greeting, qualification, objection_handling, closing, o support
- example_bot_message: un ejemplo real de la lista
- example_customer_reaction: la reacción real correspondiente
- confidence: 0.0 a 1.0, qué tan respaldado está el patrón por la cantidad de ejemplos reales

Devolvé máximo 5 patrones, solo los más claros. Si no hay ningún patrón real y accionable, devolvé un array vacío -- no inventes para completar.

Respondé ÚNICAMENTE con JSON estricto, sin markdown: {"patterns": [{"pattern_type": "...", "description": "...", "context_type": "...", "example_bot_message": "...", "example_customer_reaction": "...", "confidence": 0.0}]}`;

    const userPayload = `PARES OBSERVADOS (${outcomes.length} en total):\n${sample}`;

    if (GEMINI_KEY) {
        try {
            const response = await axios.post(
                `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.GEMINI}:generateContent?key=${GEMINI_KEY}`,
                {
                    contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPayload}` }] }],
                    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
                },
                { timeout: 20000 }
            );
            const text = (response.data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
            const parsed = JSON.parse(text);
            return parsed.patterns || [];
        } catch (err) {
            console.warn('[PatternLearning] Falló la síntesis con Gemini, probando OpenAI:', err.response?.data?.error?.message || err.message);
        }
    }

    if (!OPENAI_KEY) return [];

    try {
        // 23 dic 2026: Chat Completions -> Responses API.
        const response = await axios.post('https://api.openai.com/v1/responses', {
            model: MODELS.OPENAI_CHAT,
            input: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPayload }
            ],
            max_output_tokens: 1500,
            text: { format: { type: 'json_object' } }
        }, {
            headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'content-type': 'application/json' },
            timeout: 20000
        });
        const text = (response.data.output_text || '').trim();
        const parsed = JSON.parse(text);
        return parsed.patterns || [];
    } catch (err) {
        console.error('[PatternLearning] Falló la síntesis con OpenAI también:', err.response?.data?.error?.message || err.message);
        return [];
    }
}

/**
 * Upsert de un patrón -- si ya existe (misma descripción), incrementa
 * sample_count y promedia success_rate.
 * @returns {Promise<{isNew: boolean}>} isNew=true solo si se insertó un
 *   patrón genuinamente nuevo (no un refuerzo de uno existente) -- usado
 *   por evaluateBot() para bundlear UNA sola notificación por corrida en
 *   vez de una por patrón reforzado.
 */
async function upsertPattern({ tenantId, instanceId, pattern }) {
    const { data: existing } = await db()
        .from('learned_patterns')
        .select('id, sample_count, success_rate')
        .eq('tenant_id', tenantId)
        .eq('instance_id', instanceId)
        .eq('pattern_type', pattern.pattern_type)
        .eq('description', pattern.description)
        .maybeSingle();

    const confidence = Math.max(0, Math.min(1, Number(pattern.confidence) || 0.5));

    if (existing) {
        const newCount = existing.sample_count + 1;
        const newRate = ((existing.success_rate * existing.sample_count) + confidence) / newCount;
        await db().from('learned_patterns').update({
            sample_count: newCount,
            success_rate: newRate,
            example_bot_message: pattern.example_bot_message || undefined,
            example_customer_reaction: pattern.example_customer_reaction || undefined,
            updated_at: new Date().toISOString()
        }).eq('id', existing.id);
        return { isNew: false };
    }

    await db().from('learned_patterns').insert({
        tenant_id: tenantId,
        instance_id: instanceId,
        pattern_type: pattern.pattern_type,
        description: pattern.description,
        context_type: pattern.context_type || null,
        example_bot_message: pattern.example_bot_message || null,
        example_customer_reaction: pattern.example_customer_reaction || null,
        sample_count: 1,
        success_rate: confidence,
        is_active: true
    });
    return { isNew: true };
}

/** Mantiene como máximo RULES.MAX_ACTIVE_PATTERNS activos por bot -- desactiva los más débiles (menor success_rate) si se pasa. */
async function pruneWeakPatterns(tenantId, instanceId) {
    const { data } = await db()
        .from('learned_patterns')
        .select('id, success_rate')
        .eq('tenant_id', tenantId)
        .eq('instance_id', instanceId)
        .eq('is_active', true)
        .order('success_rate', { ascending: false });

    if (!data || data.length <= RULES.MAX_ACTIVE_PATTERNS) return;

    const toDeactivate = data.slice(RULES.MAX_ACTIVE_PATTERNS).map(p => p.id);
    if (toDeactivate.length > 0) {
        await db().from('learned_patterns').update({ is_active: false }).in('id', toDeactivate);
    }
}

async function evaluateBot({ instanceId, tenantId }) {
    try {
        const since = new Date(Date.now() - RULES.LOOKBACK_DAYS * 86400000).toISOString();
        const { data: outcomes, error } = await db()
            .from('response_outcomes')
            .select('outcome, bot_message_summary, customer_reaction_summary, context_type, response_time_seconds')
            .eq('instance_id', instanceId)
            .gte('created_at', since)
            .order('created_at', { ascending: false })
            .limit(200);

        if (error || !outcomes || outcomes.length < RULES.MIN_OUTCOMES) {
            await markChecked(instanceId);
            return;
        }

        const patterns = await synthesizePatterns({ outcomes });
        let newCount = 0;
        for (const pattern of patterns) {
            if (!pattern.pattern_type || !pattern.description) continue;
            const { isNew } = await upsertPattern({ tenantId, instanceId, pattern });
            if (isNew) newCount++;
        }

        if (patterns.length > 0) {
            await pruneWeakPatterns(tenantId, instanceId);
        }

        // Notificación bundleada UNA sola vez por corrida (no una por
        // patrón) -- refuerzos de patrones ya conocidos no generan ruido,
        // solo lo genuinamente nuevo. Sin esto, la única forma de
        // enterarse era entrar a mirar el panel del bot uno por uno.
        if (newCount > 0) {
            const { data: session } = await db()
                .from('whatsapp_sessions')
                .select('company_name')
                .eq('instance_id', instanceId)
                .maybeSingle();
            const botName = session?.company_name || 'tu bot';
            createNotification({
                tenantId,
                type: 'pattern_learned',
                title: `🧠 ${botName} aprendió ${newCount === 1 ? 'un patrón nuevo' : `${newCount} patrones nuevos`}`,
                message: `Basado en conversaciones reales de los últimos ${RULES.LOOKBACK_DAYS} días. Revisalo en la configuración del bot -- podés descartar cualquiera que no te sirva.`,
                link: `config:${instanceId}`
            });
        }

        await markChecked(instanceId);
    } catch (err) {
        console.error(`[PatternLearning] Error evaluando bot ${instanceId}:`, err.message);
        await markChecked(instanceId); // evitar reintentar el mismo bot roto en cada tick
    }
}

async function processPatternLearning() {
    return withLock(redis, 'pattern_learning_processor', 300, async () => {
        const bots = await getEligibleBots();
        if (bots.length === 0) return;

        console.log(`[PatternLearning] Evaluando ${bots.length} bot(s) con volumen suficiente...`);
        for (const bot of bots) {
            await evaluateBot(bot);
        }
    });
}

let pollingInterval = null;
function startPatternLearningProcessor(intervalMs = 6 * 60 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        processPatternLearning().catch(e => console.error('[PatternLearning] Error en ciclo de procesamiento:', e.message));
    }, intervalMs);
    pollingInterval.unref();
    console.log(`[PatternLearning] Procesador de aprendizaje de patrones iniciado (intervalo: ${intervalMs}ms)`);
}

function stopPatternLearningProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[PatternLearning] Procesador de aprendizaje de patrones detenido');
    }
}

module.exports = {
    processPatternLearning,
    startPatternLearningProcessor,
    stopPatternLearningProcessor,
    _internal: { getEligibleBots, evaluateBot, synthesizePatterns, upsertPattern, pruneWeakPatterns, RULES }
};

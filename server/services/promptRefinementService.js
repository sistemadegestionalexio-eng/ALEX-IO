/**
 * server/services/promptRefinementService.js
 *
 * Fase B del rediseño del wizard de prompts (CLAUDE.md sección 52/53).
 * Analiza las conversaciones reales de cada bot con el toggle prendido, y
 * si aparece un patrón recurrente (fricciones/objeciones que el bot no
 * maneja bien), sintetiza UNA sugerencia de prompt revisado y la encola
 * para que el dueño la apruebe o la rechace por email -- nunca se aplica
 * sola. Feature del core (sin gating de plan ni de compra, a diferencia
 * del Agente de Seguimiento), apagada por default, opt-in por bot vía
 * `bot_configs.prompt_refinement_enabled`.
 *
 * Mismo patrón arquitectónico que followUpAgentService.js: polling +
 * lock distribuido por Redis (server puede correr en 2+ droplets),
 * cola de aprobación humana reusando el mecanismo de tokens firmados ya
 * construido para el Agente de Seguimiento (server/utils/followupApprovalToken.js,
 * extendido con un campo `kind` para distinguir las dos colas).
 */

const axios = require('axios');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { loadInstanceConfig } = require('./instanceLoader');
const { sendOwnerAlertEmail } = require('./emailChannel');
const { createApprovalToken } = require('../utils/followupApprovalToken');
const { applyPromptToBotTables } = require('./botConfigService');
const conversationAnalysisService = require('./conversationAnalysisService');

const BACKEND_URL = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
const ANTHROPIC_KEY = (process.env.ANTHROPIC_API_KEY || '').trim();
const OPENAI_KEY = (process.env.OPENAI_API_KEY || '').trim();
const db = () => supabaseAdmin || supabase;

// Valores de partida, no una decisión de negocio cerrada -- mismo criterio
// que RULES en followUpAgentService.js, ajustables sin tocar la arquitectura.
const RULES = {
    LOOKBACK_DAYS: 14,
    RECHECK_COOLDOWN_DAYS: 7,
    MIN_CONVERSATIONS_ANALYZED: 8,
    MIN_NON_TRIVIAL_NOTES: 3,
    QUEUE_EXPIRES_HOURS: 72
};

const TRIVIAL_NOTE_RE = /^(ninguno|n\/?a|no aplica|-)$/i;
function isNonTrivialNote(text) {
    if (!text || typeof text !== 'string') return false;
    const t = text.trim();
    return t.length >= 15 && !TRIVIAL_NOTE_RE.test(t);
}

/** Bots con el toggle prendido y (nunca chequeados, o hace >= RECHECK_COOLDOWN_DAYS). */
async function getEligibleBots() {
    const { data, error } = await db()
        .from('bot_configs')
        .select('instance_id, tenant_id, last_prompt_refinement_check_at')
        .eq('prompt_refinement_enabled', true);

    if (error) {
        console.error('[PromptRefinement] Error leyendo bots elegibles:', error.message);
        return [];
    }

    const cutoff = Date.now() - RULES.RECHECK_COOLDOWN_DAYS * 86400000;
    return (data || []).filter(b => !b.last_prompt_refinement_check_at || new Date(b.last_prompt_refinement_check_at).getTime() < cutoff);
}

async function markChecked(instanceId) {
    await db().from('bot_configs').update({ last_prompt_refinement_check_at: new Date().toISOString() }).eq('instance_id', instanceId);
}

/**
 * Llama a Claude Sonnet 5 (thinking desactivado -- dos bugs reales de esta
 * misma sesión, ver CLAUDE.md sección 52 addendum 6, salieron de omitir
 * esto en llamadas a Sonnet 5 que generan texto largo) con fallback a
 * OpenAI gpt-4o-mini si falla, mismo patrón que draftFollowUpMessage()/
 * classifyChurnRisk() de followUpAgentService.js.
 */
async function synthesizeRefinement({ currentPrompt, notes, sampleSize }) {
    if (!ANTHROPIC_KEY && !OPENAI_KEY) {
        console.warn('[PromptRefinement] Ni ANTHROPIC_API_KEY ni OPENAI_API_KEY configuradas, no se puede sintetizar. Saltando.');
        return null;
    }

    const systemPrompt = `Sos un editor senior de prompts para bots de WhatsApp conversacionales. Te paso el prompt actual de un bot y una lista de fricciones reales detectadas en conversaciones recientes con clientes reales. Tu tarea es decidir si hace falta un ajuste concreto al prompt, y si sí, proponer el prompt COMPLETO revisado (no un fragmento, no un diff).

Reglas:
- Solo proponé un cambio si las fricciones muestran un patrón real y accionable (algo que el prompt puede corregir con una instrucción concreta). Si las notas son vagas, contradictorias entre sí, o no apuntan a nada que el prompt controle, marcá has_recommendation=false.
- No inventes información de negocio que no esté en el prompt actual ni en las notas (horarios, precios, políticas) -- si falta un dato, no lo inventes, dejá el prompt pidiendo derivar a un humano para eso.
- Mantené el tono, idioma y estructura general del prompt actual -- estás ajustando, no reescribiendo desde cero.
- confidence: "high" si el patrón aparece en varias notas de forma consistente, "medium" si aparece pero con alguna ambigüedad, "low" si es un caso aislado o dudoso -- las sugerencias "low" no se le muestran al dueño.

Respondé ÚNICAMENTE con JSON estricto, sin markdown:
{"has_recommendation": true|false, "confidence": "low"|"medium"|"high", "rationale": "string corto en español explicando qué patrón se detectó y por qué se sugiere el cambio (o por qué no)", "revised_prompt": "string con el prompt completo revisado, o null si has_recommendation es false"}`;

    const userPayload = `PROMPT ACTUAL DEL BOT:\n${currentPrompt}\n\nFRICCIONES DETECTADAS EN ${sampleSize} CONVERSACIONES RECIENTES:\n${notes.map(n => `- ${n}`).join('\n')}`;

    if (ANTHROPIC_KEY) {
        try {
            const response = await axios.post('https://api.anthropic.com/v1/messages', {
                model: 'claude-sonnet-5',
                max_tokens: 3000,
                thinking: { type: 'disabled' },
                system: systemPrompt,
                messages: [{ role: 'user', content: userPayload }]
            }, {
                headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
                timeout: 25000
            });
            let text = (response.data.content?.[0]?.text || '').trim();
            text = text.replace(/^```(json)?\n?/i, '').replace(/\n?```$/i, '').trim();
            return JSON.parse(text);
        } catch (err) {
            console.warn('[PromptRefinement] Falló la síntesis con Claude, probando OpenAI:', err.response?.data?.error?.message || err.message);
        }
    }

    if (!OPENAI_KEY) return null;

    try {
        const response = await axios.post('https://api.openai.com/v1/chat/completions', {
            model: 'gpt-4o-mini',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPayload }
            ],
            max_tokens: 3000,
            response_format: { type: 'json_object' }
        }, {
            headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'content-type': 'application/json' },
            timeout: 25000
        });
        const text = (response.data.choices?.[0]?.message?.content || '').trim();
        return JSON.parse(text);
    } catch (err) {
        console.error('[PromptRefinement] Falló la síntesis con OpenAI también:', err.response?.data?.error?.message || err.message);
        return null;
    }
}

async function enqueueRefinement({ tenantId, instanceId, currentPrompt, suggestedPrompt, rationale, confidence, sampleSize }) {
    const { data: inserted, error } = await db()
        .from('prompt_refinement_queue')
        .insert({
            tenant_id: tenantId,
            instance_id: instanceId,
            current_prompt: currentPrompt,
            suggested_prompt: suggestedPrompt,
            rationale: rationale || null,
            confidence,
            sample_size: sampleSize
        })
        .select('id')
        .single();

    if (error || !inserted) {
        // El índice único parcial (una sola 'pending' por bot) puede rechazar
        // el insert si ya había una sugerencia pendiente -- no es un error
        // real, es el comportamiento esperado.
        console.warn('[PromptRefinement] No se pudo encolar (probablemente ya hay una pendiente para este bot):', error?.message);
        return { queued: false, reason: error?.message };
    }

    const { data: session } = await db()
        .from('whatsapp_sessions')
        .select('company_name, owner_email')
        .eq('instance_id', instanceId)
        .maybeSingle();

    const companyName = session?.company_name || 'tu negocio';
    const ownerEmail = session?.owner_email;

    if (!ownerEmail) {
        console.warn(`[PromptRefinement] Instancia ${instanceId} no tiene owner_email -- la sugerencia quedó encolada pero nadie la va a ver por email (sigue visible en el panel del dashboard).`);
        return { queued: true, notified: false };
    }

    const approveUrl = `${BACKEND_URL}/api/prompt-refinement-approval/${createApprovalToken(inserted.id, 'approve', 'prompt_refinement')}/approve`;
    const rejectUrl = `${BACKEND_URL}/api/prompt-refinement-approval/${createApprovalToken(inserted.id, 'reject', 'prompt_refinement')}/reject`;

    await sendOwnerAlertEmail({
        to: ownerEmail,
        subject: `🧠 Sugerencia de mejora para el prompt de ${companyName}`,
        text: `Analizamos ${sampleSize} conversaciones recientes de tu bot y encontramos un patrón que podría estar afectando las respuestas.\n\nPor qué:\n${rationale}\n\nPrompt actual:\n${currentPrompt}\n\nPrompt sugerido:\n${suggestedPrompt}\n\nAprobar y aplicar: ${approveUrl}\nDescartar: ${rejectUrl}\n\nSi no respondés en ${RULES.QUEUE_EXPIRES_HOURS}hs, no se aplica nada.`,
        html: `<p>Analizamos <b>${sampleSize}</b> conversaciones recientes de tu bot y encontramos un patrón que podría estar afectando las respuestas.</p><p><b>Por qué:</b> ${rationale}</p><p><b>Prompt actual:</b></p><blockquote>${currentPrompt}</blockquote><p><b>Prompt sugerido:</b></p><blockquote>${suggestedPrompt}</blockquote><p><a href="${approveUrl}">✅ Aprobar y aplicar</a> &nbsp;|&nbsp; <a href="${rejectUrl}">❌ Descartar</a></p><p style="color:#888;font-size:0.9em">Si no respondés en ${RULES.QUEUE_EXPIRES_HOURS}hs, no se aplica nada.</p>`,
        tenantId
    }).catch(e => console.error('[PromptRefinement] Falló email de aprobación:', e.message));

    return { queued: true, notified: true };
}

/**
 * Analiza un bot elegible: corre analyzePeriod (llena conversation_analyses
 * con instance_id), aplica el filtro determinístico, y si pasa, sintetiza
 * y encola una sugerencia. Siempre actualiza last_prompt_refinement_check_at
 * al final, pase lo que pase, para no re-evaluar el mismo bot al día
 * siguiente.
 */
async function evaluateBot(bot) {
    const { instance_id: instanceId, tenant_id: tenantId } = bot;

    try {
        const { data: existingPending } = await db()
            .from('prompt_refinement_queue')
            .select('id')
            .eq('instance_id', instanceId)
            .eq('status', 'pending')
            .maybeSingle();
        if (existingPending) {
            console.log(`[PromptRefinement] ${instanceId} ya tiene una sugerencia pendiente, saltando.`);
            return; // no tocar last_prompt_refinement_check_at -- se re-evalúa cuando se resuelva la pendiente
        }

        await conversationAnalysisService.analyzePeriod(tenantId, RULES.LOOKBACK_DAYS, instanceId);

        const since = new Date(Date.now() - RULES.LOOKBACK_DAYS * 86400000).toISOString();
        const { data: analyses, error } = await db()
            .from('conversation_analyses')
            .select('analysis')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .gte('created_at', since);

        if (error) {
            console.error(`[PromptRefinement] Error leyendo conversation_analyses para ${instanceId}:`, error.message);
            await markChecked(instanceId);
            return;
        }

        const sampleSize = analyses?.length || 0;
        const notes = (analyses || [])
            .map(a => a.analysis?.recommendations?.script_improvement)
            .filter(isNonTrivialNote);

        if (sampleSize < RULES.MIN_CONVERSATIONS_ANALYZED || notes.length < RULES.MIN_NON_TRIVIAL_NOTES) {
            console.log(`[PromptRefinement] ${instanceId}: ${sampleSize} conversaciones, ${notes.length} notas no-triviales -- no alcanza el umbral, sin gastar síntesis.`);
            await markChecked(instanceId);
            return;
        }

        const config = await loadInstanceConfig(instanceId, tenantId);
        const currentPrompt = config?.customPrompt;
        if (!currentPrompt) {
            console.log(`[PromptRefinement] ${instanceId} no tiene custom_prompt configurado todavía -- nada que refinar.`);
            await markChecked(instanceId);
            return;
        }

        const synthesis = await synthesizeRefinement({ currentPrompt, notes, sampleSize });
        if (!synthesis?.has_recommendation || synthesis.confidence === 'low' || !synthesis.revised_prompt) {
            await markChecked(instanceId);
            return;
        }

        await enqueueRefinement({
            tenantId,
            instanceId,
            currentPrompt,
            suggestedPrompt: synthesis.revised_prompt,
            rationale: synthesis.rationale,
            confidence: synthesis.confidence,
            sampleSize
        });

        await markChecked(instanceId);
    } catch (e) {
        console.error(`[PromptRefinement] Error evaluando bot ${instanceId}:`, e.message);
        await markChecked(instanceId); // evitar reintentar el mismo bot roto todos los días
    }
}

/**
 * Resuelve un ítem de prompt_refinement_queue (approve/reject). Mismo
 * esqueleto que resolveApprovalById() en followUpAgentService.js, pero en
 * approve hace un chequeo de staleness extra: si el dueño editó el prompt
 * a mano mientras la sugerencia esperaba, no la aplica encima de una
 * edición más reciente.
 */
async function resolvePromptRefinementById(queueId, action, { expectedTenantId } = {}) {
    const { data: item, error } = await db()
        .from('prompt_refinement_queue')
        .select('*')
        .eq('id', queueId)
        .maybeSingle();

    if (error || !item) {
        return { ok: false, code: 'not_found' };
    }

    if (expectedTenantId && item.tenant_id !== expectedTenantId) {
        return { ok: false, code: 'not_found' }; // no revelar que existe en otro tenant
    }

    if (item.status !== 'pending') {
        return { ok: true, code: 'already_resolved', status: item.status };
    }

    if (new Date(item.expires_at) < new Date()) {
        await db().from('prompt_refinement_queue').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'expired' };
    }

    if (action === 'reject') {
        await db().from('prompt_refinement_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: true, code: 'rejected' };
    }

    // Aprobar: re-chequear que el prompt real actual sigue siendo el mismo
    // que cuando se generó la sugerencia -- si el dueño lo editó a mano en
    // el medio, no pisar esa edición más reciente.
    const config = await loadInstanceConfig(item.instance_id, item.tenant_id);
    if ((config?.customPrompt || '') !== item.current_prompt) {
        await db().from('prompt_refinement_queue').update({ status: 'stale', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'stale' };
    }

    const result = await applyPromptToBotTables(item.instance_id, item.tenant_id, item.suggested_prompt);
    if (!result.ok) {
        return { ok: false, code: 'apply_failed', reason: result.errors.join('; ') };
    }

    await db().from('prompt_refinement_queue').update({ status: 'applied', resolved_at: new Date().toISOString() }).eq('id', item.id);
    return { ok: true, code: 'applied', suggestedPrompt: item.suggested_prompt };
}

async function processPromptRefinements() {
    return withLock(redis, 'prompt_refinement_processor', 300, async () => {
        const bots = await getEligibleBots();
        if (bots.length === 0) return;

        console.log(`[PromptRefinement] Evaluando ${bots.length} bot(s) con el toggle prendido...`);
        for (const bot of bots) {
            await evaluateBot(bot);
        }
    });
}

let pollingInterval = null;
function startPromptRefinementProcessor(intervalMs = 24 * 60 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        processPromptRefinements().catch(e => console.error('[PromptRefinement] Error en ciclo de procesamiento:', e.message));
    }, intervalMs);
    console.log(`[PromptRefinement] Procesador de refinamiento de prompts iniciado (intervalo: ${intervalMs}ms)`);
}

function stopPromptRefinementProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[PromptRefinement] Procesador de refinamiento de prompts detenido');
    }
}

module.exports = {
    processPromptRefinements,
    startPromptRefinementProcessor,
    stopPromptRefinementProcessor,
    resolvePromptRefinementById,
    // Exportado para testing con mocks, no para uso externo normal
    _internal: {
        getEligibleBots, evaluateBot, synthesizeRefinement, enqueueRefinement, isNonTrivialNote, RULES
    }
};

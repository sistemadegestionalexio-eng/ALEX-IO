/**
 * server/services/dialerPromptRefinementService.js
 *
 * Extiende el motor de refinamiento de prompts ya probado en producción
 * (promptRefinementService.js, construido para el prompt de WhatsApp) al
 * dialer de voz saliente -- ventas Y cobranza. Mismo esqueleto exacto:
 * polling + lock distribuido por Redis, análisis de datos reales
 * (transcripts + resultados de llamadas reales, no inventados), síntesis
 * con Claude con fallback a OpenAI, cola de aprobación humana con link
 * firmado (nunca se aplica solo), chequeo de staleness al aprobar.
 *
 * Diferencia real con el de WhatsApp: no hay una capa intermedia de
 * `conversation_analyses` por llamada -- el volumen de llamadas de voz es
 * mucho menor que el de mensajes de WhatsApp, así que se le pasan los
 * transcripts reales (ya resumidos a diálogo) directo al sintetizador en
 * un solo paso, sin gastar una llamada a IA extra por conversación.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const { redis } = require('./redisService');
const { withLock } = require('../utils/redisLock');
const { notifyOwner } = require('./ownerNotifyService');
const { createApprovalToken } = require('../utils/followupApprovalToken');
const { callSequentialFallback, stripJsonFences } = require('./llmProviderCaller');
const { FALLBACK_CHAINS } = require('../config/aiModels');

const BACKEND_URL = process.env.BACKEND_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
const db = () => supabaseAdmin || supabase;

const SCRIPT_TYPES = ['sales', 'collections'];

// Valores de partida, ajustables sin tocar la arquitectura -- mismo
// criterio que RULES en promptRefinementService.js, pero con umbrales
// más bajos porque las llamadas de voz son mucho más caras/escasas que
// los mensajes de WhatsApp.
const RULES = {
    LOOKBACK_DAYS: 14,
    RECHECK_COOLDOWN_DAYS: 7,
    MIN_CALLS_ANALYZED: 5,
    QUEUE_EXPIRES_HOURS: 72
};

const PROMPT_COLUMN = { sales: 'dialer_sales_prompt', collections: 'dialer_collections_prompt' };
const ENABLED_COLUMN = { sales: 'dialer_sales_refinement_enabled', collections: 'dialer_collections_refinement_enabled' };
const CHECKED_AT_COLUMN = { sales: 'dialer_sales_refinement_checked_at', collections: 'dialer_collections_refinement_checked_at' };

/** Tenants con el toggle prendido para este scriptType (nunca chequeados, o hace >= RECHECK_COOLDOWN_DAYS). */
async function getEligibleTenants(scriptType) {
    const { data, error } = await db()
        .from('business_settings')
        .select(`tenant_id, ${CHECKED_AT_COLUMN[scriptType]}`)
        .eq(ENABLED_COLUMN[scriptType], true);

    if (error) {
        console.error(`[DialerRefinement] Error leyendo tenants elegibles (${scriptType}):`, error.message);
        return [];
    }

    const cutoff = Date.now() - RULES.RECHECK_COOLDOWN_DAYS * 86400000;
    return (data || []).filter(row => {
        const checkedAt = row[CHECKED_AT_COLUMN[scriptType]];
        return !checkedAt || new Date(checkedAt).getTime() < cutoff;
    });
}

async function markChecked(tenantId, scriptType) {
    await db().from('business_settings').update({ [CHECKED_AT_COLUMN[scriptType]]: new Date().toISOString() }).eq('tenant_id', tenantId);
}

function formatTranscript(transcript) {
    if (!Array.isArray(transcript) || transcript.length === 0) return null;
    return transcript.map(turn => `${turn.role === 'user' ? 'CLIENTE' : 'BOT'}: ${turn.content}`).join('\n');
}

/**
 * Llama a Claude Sonnet 5 (thinking desactivado, mismo motivo ya
 * documentado en promptRefinementService.js -- thinking en respuestas
 * largas de Sonnet 5 dio 2 bugs reales en esta sesión) con fallback a
 * OpenAI.
 */
async function synthesizeDialerRefinement({ currentPrompt, calls, scriptType, sampleSize }) {
    const purpose = scriptType === 'collections'
        ? 'una llamada de COBRANZA (cobrar una deuda o acordar un compromiso de pago)'
        : 'una llamada de VENTAS (calificar/cerrar un lead)';

    const systemPrompt = `Sos un editor senior de guiones para un AGENTE DE VOZ de IA que hace llamadas telefónicas reales -- no es un chatbot de texto. Te paso el guion/prompt actual y transcripts reales de llamadas recientes con su resultado. Tu tarea es decidir si hace falta un ajuste concreto al guion, y si sí, proponer el guion COMPLETO revisado (no un fragmento).

Contexto: cada llamada es ${purpose}.

Reglas:
- Solo proponé un cambio si los transcripts muestran un patrón real y accionable (una objeción mal manejada, una pregunta que el guion no contempla, un tono que genera rechazo, una oportunidad de calificar/cerrar que el guion deja pasar). Si los casos son dispares o no apuntan a nada concreto, marcá has_recommendation=false.
- El guion es hablado en voz alta por un sintetizador de voz real -- frases cortas, naturales, sin markdown, sin listas con viñetas, sin texto que suene escrito en vez de hablado.
- No inventes información de negocio que no esté en el guion actual ni en los transcripts (precios, políticas, nombres de productos) -- si falta un dato, no lo inventes.
- Mantené el tono e idioma del guion actual -- estás ajustando, no reescribiendo desde cero.
- confidence: "high" si el patrón aparece en varias llamadas de forma consistente, "medium" si aparece pero con ambigüedad, "low" si es un caso aislado -- las sugerencias "low" no se le muestran al dueño.

Respondé ÚNICAMENTE con JSON estricto, sin markdown:
{"has_recommendation": true|false, "confidence": "low"|"medium"|"high", "rationale": "string corto en español explicando qué patrón se detectó y por qué se sugiere el cambio (o por qué no)", "revised_prompt": "string con el guion completo revisado, o null si has_recommendation es false"}`;

    const callsBlock = calls.map((c, i) => {
        const outcomeStr = c.outcome ? JSON.stringify(c.outcome) : 'sin resultado registrado';
        return `--- Llamada ${i + 1} (resultado: ${outcomeStr}, transferida a humano: ${c.transferred_to_human ? 'sí' : 'no'}) ---\n${c.transcriptText}`;
    }).join('\n\n');

    const userPayload = `GUION ACTUAL DEL AGENTE DE VOZ:\n${currentPrompt}\n\nTRANSCRIPTS REALES DE ${sampleSize} LLAMADAS RECIENTES:\n${callsBlock}`;

    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI,
        systemPrompt,
        userPayload,
        { maxTokens: 3000, timeout: 25000, jsonMode: true }
    );

    if (!result) {
        console.error('[DialerRefinement] Falló la síntesis con Claude y con OpenAI -- ningún proveedor disponible.');
        return null;
    }

    try {
        return JSON.parse(stripJsonFences(result.text));
    } catch (err) {
        console.error(`[DialerRefinement] Respuesta de ${result.provider} no es JSON válido:`, err.message);
        return null;
    }
}

async function enqueueRefinement({ tenantId, scriptType, currentPrompt, suggestedPrompt, rationale, confidence, sampleSize }) {
    const { data: inserted, error } = await db()
        .from('dialer_prompt_refinement_queue')
        .insert({ tenant_id: tenantId, script_type: scriptType, current_prompt: currentPrompt, suggested_prompt: suggestedPrompt, rationale: rationale || null, confidence, sample_size: sampleSize })
        .select('id')
        .single();

    if (error || !inserted) {
        // El índice único parcial (una sola 'pending' por tenant+scriptType)
        // puede rechazar el insert si ya había una pendiente -- esperado.
        console.warn('[DialerRefinement] No se pudo encolar (probablemente ya hay una pendiente):', error?.message);
        return { queued: false, reason: error?.message };
    }

    const { data: session } = await db()
        .from('whatsapp_sessions')
        .select('company_name, owner_email')
        .eq('tenant_id', tenantId)
        .not('owner_email', 'is', null)
        .limit(1)
        .maybeSingle();

    const companyName = session?.company_name || 'tu negocio';
    const ownerEmail = session?.owner_email;
    const scriptLabel = scriptType === 'collections' ? 'cobranza' : 'ventas';

    if (!ownerEmail) {
        console.warn(`[DialerRefinement] Tenant ${tenantId} sin owner_email -- la sugerencia quedó encolada pero nadie la va a ver por email.`);
        return { queued: true, notified: false };
    }

    const approveUrl = `${BACKEND_URL}/api/dialer-refinement-approval/${createApprovalToken(inserted.id, 'approve', 'dialer_prompt_refinement')}/approve`;
    const rejectUrl = `${BACKEND_URL}/api/dialer-refinement-approval/${createApprovalToken(inserted.id, 'reject', 'dialer_prompt_refinement')}/reject`;

    await notifyOwner({
        to: ownerEmail,
        subject: `📞 Sugerencia de mejora para tu guion de llamadas de ${scriptLabel} (${companyName})`,
        text: `Analizamos ${sampleSize} llamadas reales recientes de tu dialer de ${scriptLabel} y encontramos un patrón que podría estar afectando los resultados.\n\nPor qué:\n${rationale}\n\nGuion actual:\n${currentPrompt}\n\nGuion sugerido:\n${suggestedPrompt}\n\nAprobar y aplicar: ${approveUrl}\nDescartar: ${rejectUrl}\n\nSi no respondés en ${RULES.QUEUE_EXPIRES_HOURS}hs, no se aplica nada.`,
        html: `<p>Analizamos <b>${sampleSize}</b> llamadas reales recientes de tu dialer de ${scriptLabel} y encontramos un patrón que podría estar afectando los resultados.</p><p><b>Por qué:</b> ${rationale}</p><p><b>Guion actual:</b></p><blockquote>${currentPrompt}</blockquote><p><b>Guion sugerido:</b></p><blockquote>${suggestedPrompt}</blockquote><p><a href="${approveUrl}">✅ Aprobar y aplicar</a> &nbsp;|&nbsp; <a href="${rejectUrl}">❌ Descartar</a></p><p style="color:#888;font-size:0.9em">Si no respondés en ${RULES.QUEUE_EXPIRES_HOURS}hs, no se aplica nada.</p>`,
        tenantId
    }).catch(e => console.error('[DialerRefinement] Falló email de aprobación:', e.message));

    return { queued: true, notified: true };
}

async function evaluateTenant(tenantId, scriptType) {
    try {
        const { data: existingPending } = await db()
            .from('dialer_prompt_refinement_queue')
            .select('id')
            .eq('tenant_id', tenantId)
            .eq('script_type', scriptType)
            .eq('status', 'pending')
            .maybeSingle();
        if (existingPending) {
            console.log(`[DialerRefinement] ${tenantId}/${scriptType} ya tiene una sugerencia pendiente, saltando.`);
            return; // no tocar checked_at -- se re-evalúa cuando se resuelva la pendiente
        }

        const since = new Date(Date.now() - RULES.LOOKBACK_DAYS * 86400000).toISOString();
        const { data: rows, error } = await db()
            .from('dialer_call_log')
            .select('outcome, transferred_to_human, transcript')
            .eq('tenant_id', tenantId)
            .eq('script_type', scriptType)
            .not('transcript', 'is', null)
            .gte('created_at', since);

        if (error) {
            console.error(`[DialerRefinement] Error leyendo dialer_call_log para ${tenantId}/${scriptType}:`, error.message);
            await markChecked(tenantId, scriptType);
            return;
        }

        const calls = (rows || [])
            .map(r => ({ outcome: r.outcome, transferred_to_human: r.transferred_to_human, transcriptText: formatTranscript(r.transcript) }))
            .filter(c => c.transcriptText);

        if (calls.length < RULES.MIN_CALLS_ANALYZED) {
            console.log(`[DialerRefinement] ${tenantId}/${scriptType}: ${calls.length} llamadas con transcript -- no alcanza el umbral (${RULES.MIN_CALLS_ANALYZED}), sin gastar síntesis.`);
            await markChecked(tenantId, scriptType);
            return;
        }

        const { data: settings } = await db()
            .from('business_settings')
            .select(PROMPT_COLUMN[scriptType])
            .eq('tenant_id', tenantId)
            .maybeSingle();
        const currentPrompt = settings?.[PROMPT_COLUMN[scriptType]];
        if (!currentPrompt) {
            console.log(`[DialerRefinement] ${tenantId}/${scriptType} no tiene guion configurado -- nada que refinar.`);
            await markChecked(tenantId, scriptType);
            return;
        }

        const synthesis = await synthesizeDialerRefinement({ currentPrompt, calls, scriptType, sampleSize: calls.length });
        if (!synthesis?.has_recommendation || synthesis.confidence === 'low' || !synthesis.revised_prompt) {
            await markChecked(tenantId, scriptType);
            return;
        }

        await enqueueRefinement({
            tenantId, scriptType, currentPrompt,
            suggestedPrompt: synthesis.revised_prompt,
            rationale: synthesis.rationale,
            confidence: synthesis.confidence,
            sampleSize: calls.length
        });

        await markChecked(tenantId, scriptType);
    } catch (e) {
        console.error(`[DialerRefinement] Error evaluando ${tenantId}/${scriptType}:`, e.message);
        await markChecked(tenantId, scriptType); // evitar reintentar el mismo tenant roto todos los días
    }
}

/**
 * Resuelve un ítem de dialer_prompt_refinement_queue (approve/reject).
 * Mismo esqueleto que resolvePromptRefinementById() -- en approve hace un
 * chequeo de staleness: si el dueño editó el guion a mano mientras la
 * sugerencia esperaba, no la aplica encima de esa edición más reciente.
 */
async function resolveDialerRefinementById(queueId, action) {
    const { data: item, error } = await db()
        .from('dialer_prompt_refinement_queue')
        .select('*')
        .eq('id', queueId)
        .maybeSingle();

    if (error || !item) return { ok: false, code: 'not_found' };

    if (item.status !== 'pending') return { ok: true, code: 'already_resolved', status: item.status };

    if (new Date(item.expires_at) < new Date()) {
        await db().from('dialer_prompt_refinement_queue').update({ status: 'expired', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'expired' };
    }

    if (action === 'reject') {
        await db().from('dialer_prompt_refinement_queue').update({ status: 'rejected', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: true, code: 'rejected' };
    }

    const column = PROMPT_COLUMN[item.script_type];
    const { data: settings } = await db().from('business_settings').select(column).eq('tenant_id', item.tenant_id).maybeSingle();
    if ((settings?.[column] || '') !== item.current_prompt) {
        await db().from('dialer_prompt_refinement_queue').update({ status: 'stale', resolved_at: new Date().toISOString() }).eq('id', item.id);
        return { ok: false, code: 'stale' };
    }

    const { error: applyErr } = await db().from('business_settings').update({ [column]: item.suggested_prompt }).eq('tenant_id', item.tenant_id);
    if (applyErr) return { ok: false, code: 'apply_failed', reason: applyErr.message };

    await db().from('dialer_prompt_refinement_queue').update({ status: 'applied', resolved_at: new Date().toISOString() }).eq('id', item.id);
    return { ok: true, code: 'applied', suggestedPrompt: item.suggested_prompt };
}

async function processDialerPromptRefinements() {
    return withLock(redis, 'dialer_prompt_refinement_processor', 300, async () => {
        for (const scriptType of SCRIPT_TYPES) {
            const tenants = await getEligibleTenants(scriptType);
            if (tenants.length === 0) continue;
            console.log(`[DialerRefinement] Evaluando ${tenants.length} tenant(s) con el toggle de ${scriptType} prendido...`);
            for (const row of tenants) {
                await evaluateTenant(row.tenant_id, scriptType);
            }
        }
    });
}

let pollingInterval = null;
function startDialerPromptRefinementProcessor(intervalMs = 24 * 60 * 60 * 1000) {
    if (pollingInterval) clearInterval(pollingInterval);
    pollingInterval = setInterval(() => {
        processDialerPromptRefinements().catch(e => console.error('[DialerRefinement] Error en ciclo de procesamiento:', e.message));
    }, intervalMs);
    pollingInterval.unref();
    console.log(`[DialerRefinement] Procesador de refinamiento del dialer iniciado (intervalo: ${intervalMs}ms)`);
}

function stopDialerPromptRefinementProcessor() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log('[DialerRefinement] Procesador de refinamiento del dialer detenido');
    }
}

module.exports = {
    processDialerPromptRefinements,
    startDialerPromptRefinementProcessor,
    stopDialerPromptRefinementProcessor,
    resolveDialerRefinementById,
    _internal: { getEligibleTenants, evaluateTenant, synthesizeDialerRefinement, enqueueRefinement, formatTranscript, RULES }
};

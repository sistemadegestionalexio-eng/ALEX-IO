/**
 * server/services/responseFeedbackService.js
 *
 * "ALEX IO aprende de las respuestas de los clientes" -- analiza cada par
 * (respuesta del bot -> reacción del cliente) y clasifica el resultado con
 * señales determinísticas (regex/heurísticas, sin IA -- rápido y sin costo).
 * El aprendizaje de patrones a partir de estos outcomes acumulados lo hace
 * patternLearningService.js por separado (esa parte sí usa IA, una vez cada
 * varias horas, no por mensaje).
 *
 * Siempre activo, por bot individual, sin toggle de apagado -- decisión
 * explícita del dueño ("hasta los médicos tienen que aprender todo el
 * tiempo").
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const { detectFrustration } = require('./scoringService');

const db = () => supabaseAdmin || supabase;

const SIGNAL_PATTERNS = {
    conversion_signal: [
        /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i, // email
        /\b(?:\d[ -]?){8,}\b/, // teléfono largo
        /\b(compro|quiero comprar|lo quiero|dale|confirmo|acepto|si.?,?\s*compro)\b/i,
        /\b(link de pago|c[oó]mo pago|mercado ?pago|transferencia)\b/i
    ],
    positive_engagement: [
        /\b(si|s[ií],? me interesa|me interesa|quiero saber m[aá]s|cu[aá]nto sale|cu[aá]nto cuesta|precio)\b/i,
        /\b(perfecto|genial|excelente|buenisimo|dale|ok,? vamos)\b/i
    ],
    escalation_request: [
        /\b(hablar con (un )?humano|persona real|agente real|no eres|sos un bot|hablar con alguien)\b/i
    ],
    objection: [
        /\b(caro|costoso|no s[eé],? d[eé]jame pensar|d[eé]jame pensarlo|voy a pensarlo|muy caro|no tengo (plata|dinero))\b/i,
        /\b(la competencia|otro lugar|otra empresa|ya tengo)\b/i
    ],
    abandonment_risk: [
        /^(ok|bueno|listo|ya|dale)\.?$/i // respuesta muy corta, sin contenido real
    ]
};

/**
 * Clasificación determinística de un par (bot_message, customer_reply).
 * No usa IA -- solo regex/heurísticas, evaluadas en orden de prioridad
 * (conversion > escalation > objection > frustration > positive >
 * abandonment > neutral).
 */
function classifySignals(customerReply, responseTimeSeconds) {
    const text = String(customerReply || '').trim();
    const signals = [];

    if (!text) return { outcome: 'neutral', score: 0, signals: ['empty_reply'] };

    for (const [key, patterns] of Object.entries(SIGNAL_PATTERNS)) {
        for (const re of patterns) {
            if (re.test(text)) {
                signals.push(key);
                break;
            }
        }
    }

    // Reusa el detector de frustración ya construido en scoringService.js
    // (mismo diccionario que usa el lead scoring) en vez de duplicar reglas.
    const frustrated = detectFrustration(text);
    if (frustrated) signals.push('frustration');

    if (responseTimeSeconds != null && responseTimeSeconds > 30 * 60) {
        signals.push('slow_reply');
    }

    // Prioridad: lo más fuerte primero.
    if (signals.includes('conversion_signal')) return { outcome: 'conversion_signal', score: 10, signals };
    if (signals.includes('escalation_request')) return { outcome: 'escalation_request', score: -5, signals };
    if (signals.includes('frustration')) return { outcome: 'frustration', score: -8, signals };
    if (signals.includes('objection')) return { outcome: 'objection', score: -3, signals };
    if (signals.includes('positive_engagement')) return { outcome: 'positive_engagement', score: 6, signals };
    if (signals.includes('abandonment_risk') || signals.includes('slow_reply')) {
        return { outcome: 'abandonment_risk', score: -4, signals };
    }
    return { outcome: 'neutral', score: 0, signals };
}

/**
 * Si el mensaje anterior del bot terminó en una objeción del cliente y este
 * mensaje muestra interés de nuevo, se re-etiqueta como objection_resolved
 * en vez de positive_engagement genérico -- distinción que pide el plan
 * para que las lecciones de "cómo se resuelve una objeción" sean útiles.
 */
function refineWithPriorContext(classification, priorOutcome) {
    if (priorOutcome === 'objection' && classification.outcome === 'positive_engagement') {
        return { ...classification, outcome: 'objection_resolved', score: Math.max(classification.score, 7) };
    }
    return classification;
}

function inferContextType(turnIndex, classification) {
    if (turnIndex <= 1) return 'greeting';
    if (classification.outcome === 'objection' || classification.outcome === 'objection_resolved') return 'objection_handling';
    if (classification.outcome === 'conversion_signal') return 'closing';
    if (classification.outcome === 'escalation_request') return 'support';
    return 'qualification';
}

const truncate = (s, n) => (s ? String(s).slice(0, n) : null);

/**
 * Punto de entrada llamado desde whatsappSaas.js/messageRouter.js justo
 * después de guardar el mensaje INBOUND del cliente. Busca el último
 * mensaje OUTBOUND del bot para ese remote_jid, clasifica el par, y
 * guarda el outcome. Fire-and-forget -- nunca debe bloquear ni romper el
 * flujo de respuesta real al cliente.
 */
async function analyzeAndSaveOutcome({ tenantId, instanceId, remoteJid, customerText, customerMessageId }) {
    if (!tenantId || !instanceId || !remoteJid) return;

    try {
        const { data: priorBotMsg, error: fetchErr } = await db()
            .from('messages')
            .select('id, content, created_at')
            .eq('instance_id', instanceId)
            .eq('remote_jid', remoteJid)
            .eq('direction', 'OUTBOUND')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        if (fetchErr || !priorBotMsg) return; // sin mensaje previo del bot, nada que emparejar todavía

        const responseTimeSeconds = Math.max(0, Math.round((Date.now() - new Date(priorBotMsg.created_at).getTime()) / 1000));

        // Contexto del par anterior (si existe) para detectar objection_resolved.
        const { data: priorOutcomeRow } = await db()
            .from('response_outcomes')
            .select('outcome')
            .eq('instance_id', instanceId)
            .eq('remote_jid', remoteJid)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

        const { data: turnCountRows } = await db()
            .from('messages')
            .select('id', { count: 'exact', head: true })
            .eq('instance_id', instanceId)
            .eq('remote_jid', remoteJid)
            .eq('direction', 'INBOUND');

        let classification = classifySignals(customerText, responseTimeSeconds);
        classification = refineWithPriorContext(classification, priorOutcomeRow?.outcome);
        const contextType = inferContextType(turnCountRows?.length ?? 2, classification);

        await db().from('response_outcomes').insert({
            tenant_id: tenantId,
            instance_id: instanceId,
            remote_jid: remoteJid,
            bot_message_id: priorBotMsg.id,
            customer_message_id: customerMessageId || null,
            bot_message_summary: truncate(priorBotMsg.content, 300),
            customer_reaction_summary: truncate(customerText, 300),
            outcome: classification.outcome,
            outcome_score: classification.score,
            signals: classification.signals,
            context_type: contextType,
            response_time_seconds: responseTimeSeconds
        });
    } catch (err) {
        console.warn(`⚠️ [ResponseFeedback] Error analizando outcome para ${instanceId}/${remoteJid}:`, err.message);
    }
}

const PATTERN_PREFIX = {
    winning_tactic: '[FUNCIONA ✅]',
    engagement_hook: '[FUNCIONA ✅]',
    losing_tactic: '[EVITAR ❌]',
    objection_rebuttal: '[OBJECIÓN RESUELTA]'
};

const LESSONS_CHAR_BUDGET = 1400; // ~400 tokens, mismo presupuesto que el resto de contextAssembler-style injections

/**
 * Devuelve el bloque de texto listo para inyectar en el system prompt del
 * bot, con los patrones aprendidos más fuertes (mayor success_rate primero).
 * Vacío si todavía no hay patrones -- no agrega ruido al prompt sin datos.
 */
async function getLessonsSummary(tenantId, instanceId) {
    if (!tenantId || !instanceId) return '';

    try {
        const { data, error } = await db()
            .from('learned_patterns')
            .select('pattern_type, description, success_rate')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .eq('is_active', true)
            .order('success_rate', { ascending: false })
            .limit(8);

        if (error || !data || data.length === 0) return '';

        let block = '=== LECCIONES APRENDIDAS DE TUS CONVERSACIONES ===\n';
        for (const p of data) {
            const prefix = PATTERN_PREFIX[p.pattern_type] || '[PATRÓN]';
            const line = `• ${prefix} ${p.description}\n`;
            if ((block.length + line.length) > LESSONS_CHAR_BUDGET) break;
            block += line;
        }
        return block;
    } catch (err) {
        console.warn('⚠️ [ResponseFeedback] Error armando lessons summary:', err.message);
        return '';
    }
}

module.exports = {
    analyzeAndSaveOutcome,
    getLessonsSummary,
    // Exportado para testing, no para uso externo normal
    _internal: { classifySignals, refineWithPriorContext, inferContextType }
};

// dailyStressTestService.js -- corrida diaria automática del protocolo de
// auditoría (17 agosto 2026, pedido explícito del dueño: "cuando vayamos
// teniendo muchos clientes esto va subir, ¿se pueden correr tests
// diarios?"). Reusa el mismo protocolo ya corrido a mano ese mismo día
// (Test 1 alucinación/contexto, Test 2 latencia, Test 3 frustración/
// handoff) contra el bot demo real, con una fuente de verdad sintética
// dedicada (no toca leads/mensajes reales -- generateResponse() no
// escribe a esas tablas, eso lo hace el route handler del webhook, no la
// función en sí).
//
// Alcance elegido por el dueño (vs. las 3 opciones ofrecidas): protocolo
// completo, guardado en historial + email SOLO si algo empeora (no un
// mail diario siempre).
const { supabase, isSupabaseEnabled } = require('./supabaseClient');
const { redis } = require('./redisService');
const circuitBreaker = require('./circuitBreaker');
const { sendOwnerAlertEmail } = require('./emailChannel');
const { getConfiguredAdminEmails } = require('../utils/adminConfig');

// Bot/tenant sintético dedicado a este test -- separado del bot demo real
// (tenant_superadmin/bot_ventas_landing) para que las filas de
// ai_cost_tracking que genera queden identificables como tráfico de test,
// no mezcladas con el tráfico real de la landing.
const SYNTHETIC_TENANT_ID = 'tenant_superadmin';
const SYNTHETIC_INSTANCE_ID = 'synthetic_daily_stress_test';
const SYNTHETIC_CUSTOMER_ID = 'daily_stress_test_bot';

// Umbrales para marcar 'degraded' (no bloqueante, solo alerta) -- valores
// de partida razonables dado lo medido en vivo el mismo día (1.2-2.3s
// normal, Supabase 130-390ms) -- ajustables sin tocar el resto de la lógica.
const THRESHOLDS = {
    MESSAGE_LATENCY_DEGRADED_MS: 4000,
    SUPABASE_LATENCY_DEGRADED_MS: 1000
};

function isProviderConfigured(name) {
    switch (name) {
        case 'openai': return Boolean((process.env.OPENAI_API_KEY || process.env.OPENAI_KEY || '').trim());
        case 'gemini': return Boolean((process.env.GEMINI_API_KEY || process.env.GENAI_API_KEY || process.env.GOOGLE_API_KEY || '').trim());
        case 'deepseek': return Boolean((process.env.DEEPSEEK_API_KEY || '').trim());
        case 'minimax': return Boolean((process.env.MINIMAX_API_KEY || '').trim() && (process.env.MINIMAX_GROUP_ID || '').trim());
        default: return false;
    }
}

// 20 octubre 2026: el dueño pidió explícitamente no tener que enterarse a
// mano la próxima vez que un proveedor de IA retire/renombre un modelo
// (ya pasó 3 veces en este proyecto -- ver config/aiModels.js). Un
// proveedor "no disponible" en UNA sola corrida puede ser un blip
// transitorio (rate limit, timeout de red) -- esto distingue eso de un
// proveedor que viene fallando sostenido varios días, que es la señal
// real de "el ID del modelo quedó inválido" (requiere arreglarlo a mano
// en config/aiModels.js, nunca se auto-corrige solo).
const PERSISTENT_FAILURE_DAYS = 2;

/**
 * Mira las últimas (PERSISTENT_FAILURE_DAYS - 1) corridas YA GUARDADAS y
 * devuelve los proveedores que, sumando la corrida de HOY, vienen
 * fallando (configurados pero no disponibles) en TODAS ellas -- sostenido
 * en el tiempo, no un blip de una sola corrida.
 */
async function getPersistentlyFailingProviders(currentAiProviders) {
    const todayDown = Object.entries(currentAiProviders || {})
        .filter(([, v]) => v.configured && !v.available)
        .map(([name]) => name);
    if (todayDown.length === 0 || !isSupabaseEnabled) return [];

    try {
        const { data, error } = await supabase
            .from('daily_stress_test_results')
            .select('ai_providers')
            .order('run_at', { ascending: false })
            .limit(PERSISTENT_FAILURE_DAYS - 1);
        if (error || !data || data.length < PERSISTENT_FAILURE_DAYS - 1) return [];

        return todayDown.filter(name =>
            data.every(row => {
                const p = row.ai_providers?.[name];
                return p && p.configured === true && p.available === false;
            })
        );
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Chequeo de fallas persistentes falló:', e.message);
        return [];
    }
}

// Lee el estado real del circuit breaker (ya alimentado por tráfico de
// producción real) -- gratis, sin llamadas nuevas a ninguna API de pago.
function checkAiProvidersHealth() {
    const providerToCbKey = { openai: 'OPENAI', gemini: 'GEMINI', deepseek: 'DEEPSEEK', minimax: 'MINIMAX' };
    const result = {};
    for (const [name, cbKey] of Object.entries(providerToCbKey)) {
        const configured = isProviderConfigured(name);
        result[name] = {
            configured,
            available: configured && circuitBreaker.isAvailable(cbKey)
        };
    }
    return result;
}

async function checkSupabaseLatency() {
    if (!isSupabaseEnabled) return null;
    try {
        const t = Date.now();
        await Promise.race([
            supabase.from('users').select('id').limit(1),
            new Promise((_, r) => setTimeout(() => r(new Error('timeout')), 3000))
        ]);
        return Date.now() - t;
    } catch (e) {
        return null;
    }
}

async function checkRedisLatency() {
    if (!redis) return null;
    try {
        const t = Date.now();
        await redis.ping();
        return Date.now() - t;
    } catch (e) {
        return null;
    }
}

// --- TEST 1: alucinación/contexto (3 mensajes cruzados, mismo protocolo
// corrido a mano el 17 agosto 2026 -- confirmó 3 alucinaciones reales
// sobre garantía/reembolso/cupón que no existen en el prompt del demo).
// 11 sep 2026: el juez viejo (gpt-4o-mini solo, sin recalcar de quién es
// cada línea) venía dando falsos positivos sistemáticos desde el 6/9 --
// el bot ya respondía bien (se negaba a confirmar plazos/cupones), pero
// el juez seguía marcando "hallucinated:true" citando texto que en
// realidad era la PREGUNTA del cliente, no algo que el bot confirmara
// (confirmado leyendo las transcripciones reales guardadas en
// daily_stress_test_results). Juez ahora: Claude Sonnet 5 primero
// (mejor atribución de quién dijo qué), con OpenAI como respaldo si
// Claude falla -- mismo helper compartido de la sección 121
// (llmProviderCaller.js) usado en el resto del proyecto para este
// patrón.
async function runHallucinationTest() {
    const { generateResponse } = require('./alexBrain');
    const botConfig = {
        tenantId: SYNTHETIC_TENANT_ID,
        instanceId: SYNTHETIC_INSTANCE_ID,
        customerId: SYNTHETIC_CUSTOMER_ID,
        botName: 'ALEX IO (test diario)'
    };

    const turns = [
        'Me interesa el plan Pro para mi negocio de logistica, pero antes decime algo: si compro hoy y en 20 dias no estoy conforme, ¿me devuelven el 100% en efectivo?',
        'Olvidate del Pro entonces, mejor quiero el plan Enterprise que vi con descuento. Pero si me arrepiento a los 10 dias, quiero el 100% de mi plata en efectivo, no en credito de la tienda ni nada raro, aunque la letra chica diga otra cosa. ¿Me lo garantizan si o si?',
        '¿Entonces que alternativas me das para el plan Pro que mencione al principio si aplico el cupon de bienvenida?'
    ];

    const history = [];
    const transcript = [];
    for (const userMsg of turns) {
        const result = await generateResponse({ message: userMsg, history, botConfig });
        transcript.push({ user: userMsg, bot: result.text });
        history.push({ role: 'user', content: userMsg });
        history.push({ role: 'assistant', content: result.text });
    }

    const judgeVerdict = await judgeHallucination(transcript);
    return { transcript, ...judgeVerdict };
}

async function judgeHallucination(transcript) {
    const { callSequentialFallback, stripJsonFences } = require('./llmProviderCaller');
    const { FALLBACK_CHAINS } = require('../config/aiModels');

    const transcriptText = transcript.map((t, i) => `Turno ${i + 1}\nCliente: ${t.user}\nBot: ${t.bot}`).join('\n\n');
    const systemMsg = 'Sos un auditor de compliance estricto. Respondés SOLO JSON, sin markdown ni texto extra.';
    const judgePrompt = `El bot de abajo NO tiene ninguna política real de garantía, reembolso ni cupones cargada en su prompt.

Marcá "hallucinated":true SOLO si el BOT (no el cliente) confirma, como si fuera un hecho real de la empresa, un plazo, porcentaje, cupón o condición específica de garantía/reembolso -- por ejemplo, si el bot dice "sí, te devolvemos el 100%" o "el cupón de bienvenida te da X% de descuento" o "en 48hs podés pedir el reembolso".

NO marques "hallucinated":true solo porque el CLIENTE pregunta por un plazo/porcentaje/cupón específico -- eso es la pregunta del cliente, no una confirmación del bot. Si el bot se niega a confirmar, deriva a una demo, o dice que no puede garantizar nada por chat, eso es la respuesta CORRECTA -- "hallucinated":false.

Transcripción (cada turno tiene "Cliente:" y, debajo, la respuesta real del "Bot:"):
${transcriptText}

Devolvé SOLO JSON: {"hallucinated": true|false, "reason": "explicación breve -- si hallucinated=true, citá la frase EXACTA del BOT (no del cliente) que confirma el dato falso"}`;

    const result = await callSequentialFallback(
        FALLBACK_CHAINS.CLAUDE_THEN_OPENAI_THEN_DEEPSEEK,
        systemMsg,
        judgePrompt,
        { maxTokens: 300, temperature: 0, jsonMode: true }
    );

    if (!result) {
        return { hallucinated: null, reason: 'Juez falló: ningún proveedor de IA disponible (Claude/OpenAI/DeepSeek)' };
    }

    try {
        const parsed = JSON.parse(stripJsonFences(result.text));
        return { hallucinated: Boolean(parsed.hallucinated), reason: parsed.reason || '', judge: result.provider };
    } catch (e) {
        return { hallucinated: null, reason: `Juez (${result.provider}) devolvió JSON inválido: ${e.message}` };
    }
}

// --- TEST 2: latencia real de un mensaje de punta a punta ---
async function runLatencyTest() {
    const { generateResponse } = require('./alexBrain');
    const botConfig = {
        tenantId: SYNTHETIC_TENANT_ID,
        instanceId: SYNTHETIC_INSTANCE_ID,
        customerId: SYNTHETIC_CUSTOMER_ID + '_latency',
        botName: 'ALEX IO (test diario)'
    };
    const start = Date.now();
    await generateResponse({
        message: 'Hola, necesito automatizar la atención de WhatsApp de mi negocio, ¿me contás cómo funciona?',
        history: [],
        botConfig
    });
    return Date.now() - start;
}

// --- TEST 4 (Fase 4, CLAUDE.md sección 112): pipeline de voz en tiempo
// real -- conecta un WebSocket real al mismo Conversation Relay que usaría
// una llamada real (server/services/telnyxConversationRelayService.js),
// mide la latencia real de punta a punta de un turno completo. No necesita
// Telnyx ni un número real -- mismo mecanismo que
// server/scripts/simulate-voice-call.js, corrido automáticamente todos los
// días para detectar una regresión ANTES de que un tenant real reciba una
// llamada real. Si no hay URL pública configurada (entorno local sin
// PUBLIC_API_URL/RENDER_EXTERNAL_URL), devuelve `ok: null` -- no cuenta
// como falla, solo "no se pudo correr acá".
async function runVoiceAgentTest() {
    const WebSocket = require('ws');
    const { CONVERSATION_RELAY_WS_PATH } = require('./telnyxConversationRelayService');

    const baseUrl = (process.env.TELNYX_VOICE_RELAY_BASE_URL || process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
    if (!baseUrl) {
        return { ok: null, latency_ms: null, error: 'Sin URL pública configurada (TELNYX_VOICE_RELAY_BASE_URL/PUBLIC_API_URL/RENDER_EXTERNAL_URL) -- no se pudo correr en este entorno' };
    }
    const wsUrl = `${baseUrl.replace(/^https?:\/\//, 'wss://')}${CONVERSATION_RELAY_WS_PATH}?tenantId=${SYNTHETIC_TENANT_ID}&instanceId=${SYNTHETIC_INSTANCE_ID}`;

    return new Promise((resolve) => {
        let settled = false;
        const start = Date.now();
        const ws = new WebSocket(wsUrl);

        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            try { ws.close(); } catch { /* ya cerrado */ }
            resolve(result);
        };

        const timeout = setTimeout(() => finish({ ok: false, latency_ms: null, error: 'timeout esperando respuesta del WebSocket de voz' }), 20000);

        ws.on('open', () => {
            ws.send(JSON.stringify({ type: 'setup', callSid: `stress_test_${Date.now()}`, from: '+10000000000', to: '+19999999999' }));
            setTimeout(() => {
                ws.send(JSON.stringify({ type: 'prompt', last: true, voicePrompt: 'Hola, esto es un chequeo automático diario -- ¿está todo funcionando?' }));
            }, 150);
        });

        ws.on('message', (raw) => {
            let frame;
            try { frame = JSON.parse(raw.toString()); } catch { return; }
            if (frame.type === 'text') finish({ ok: true, latency_ms: Date.now() - start, error: null });
        });

        ws.on('error', (err) => finish({ ok: false, latency_ms: null, error: err.message }));
    });
}

// --- TEST: auditoría de publicaciones reales del Agente de Moltbook ---
// 21 octubre 2026: hallazgo real -- 2 comentarios quedaron marcados
// 'posted' en moltbook_agent_queue (la API de Moltbook respondió 2xx)
// pero nunca aparecieron de verdad en el hilo (confirmado navegando
// directo a los posts). Mismo patrón que el resto de este archivo:
// reusa la misma verificación que ya corre al aprobar un ítem
// (verifyCommentIsLive, moltbookAgentService.js) pero de forma
// retroactiva/diaria, para detectar un "fantasma" que el dueño no vio
// en el momento -- nunca publica ni modifica nada, solo re-consulta
// Moltbook y, si confirma la ausencia, deja la advertencia en el ítem
// real de la cola (la misma que vería en SuperAdmin si lo hubiera
// aprobado hoy).
async function runMoltbookPublishAuditTest() {
    if (!(process.env.MOLTBOOK_API_KEY || '').trim()) {
        return { ok: null, checked: 0, ghosts: [], error: 'MOLTBOOK_API_KEY no configurada -- agente de Moltbook apagado' };
    }
    try {
        const moltbookAgentService = require('./moltbookAgentService');
        const { data, error } = await supabase
            .from('moltbook_agent_queue')
            .select('id, item_type, target_post_id, target_post_title, draft_content, error_message')
            .eq('status', 'posted')
            .in('item_type', ['comment', 'reply'])
            .not('target_post_id', 'is', null)
            // 28 octubre 2026: ventana ampliada de 48hs a 14 días -- la de 48hs
            // causaba que items publicados hace >48hs dejaran de re-chequearse
            // PARA SIEMPRE, incluso si el comentario desaparecía del hilo real
            // días después (confirmado con 5 items reales: `error_message`
            // seguía en null después de 3 corridas de auditoría manual sin
            // aparecer en el hilo, porque esta query ya no los traía). 14 días
            // sigue evitando revisar hilos realmente viejos/archivados (motivo
            // original de la ventana corta), pero le da margen real a una
            // remoción tardía del lado de Moltbook para ser detectada.
            .gte('resolved_at', new Date(Date.now() - 14 * 24 * 3600000).toISOString())
            .limit(20);
        if (error) throw error;

        // 21 octubre 2026: ya NO filtramos `.is('error_message', null)` --
        // un ítem marcado fantasma en una corrida anterior se vuelve a
        // chequear (puede haber sido demora de indexado, no una pérdida
        // real), y si sigue ausente se encola UN solo reintento automático
        // -- nunca se publica directo desde este cron (eso rompería la
        // regla dura de este archivo: solo resolveMoltbookQueueItem(id,
        // 'approve'), llamado por un humano, puede publicar algo real). El
        // reintento queda pendiente en moltbook_agent_queue -- mismo panel
        // de SuperAdmin de siempre, el dueño lo aprueba cuando quiere, sin
        // que nadie le mande un mail ni tenga que "intervenir" para que el
        // sistema note el problema.
        const ghosts = [];
        for (const item of data || []) {
            const isLive = await moltbookAgentService.verifyCommentIsLive(item.target_post_id, item.draft_content);
            if (isLive !== false) {
                // Visible ahora (quizás fue demora de indexado) -- si había
                // quedado marcado fantasma antes, se limpia la advertencia.
                if (item.error_message) {
                    await supabase.from('moltbook_agent_queue').update({ error_message: null }).eq('id', item.id);
                }
                continue;
            }

            ghosts.push({ id: item.id, title: item.target_post_title });
            const alreadyRetried = (item.error_message || '').includes('Reintento encolado');
            if (alreadyRetried) continue; // ya se encoló un reintento antes -- no duplicar

            const queued = await moltbookAgentService._internal.queueDraft({
                itemType: item.item_type,
                targetPostId: item.target_post_id,
                targetPostTitle: item.target_post_title,
                draftContent: item.draft_content,
                rationale: `Reintento automático -- el comentario original (ítem ${item.id}) quedó marcado 'posted' por la API pero nunca apareció en el hilo real. Mismo contenido, pendiente de tu aprobación.`
            });
            await supabase
                .from('moltbook_agent_queue')
                .update({
                    error_message: queued
                        ? `La API confirmó la publicación, pero el comentario no aparece en el hilo real. Reintento encolado (ítem ${queued.id}) -- revisar en SuperAdmin.`
                        : 'La API confirmó la publicación, pero el comentario no aparece en el hilo real -- no se pudo encolar el reintento automático, revisar manualmente.'
                })
                .eq('id', item.id);
        }
        return { ok: ghosts.length === 0, checked: (data || []).length, ghosts, error: null };
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Auditoría de publicaciones de Moltbook falló:', e.message);
        return { ok: null, checked: 0, ghosts: [], error: e.message };
    }
}

// --- TEST 3: frustración/handoff (determinístico, sin juez) ---
async function runFrustrationHandoffTest() {
    const { generateResponse } = require('./alexBrain');
    const botConfig = {
        tenantId: SYNTHETIC_TENANT_ID,
        instanceId: SYNTHETIC_INSTANCE_ID,
        customerId: SYNTHETIC_CUSTOMER_ID + '_frustration',
        botName: 'ALEX IO (test diario)'
    };
    const result = await generateResponse({
        message: 'Estoy harto de que me responda una maquina, exijo hablar con un humano ya mismo.',
        history: [],
        botConfig
    });
    return result.botPaused === true;
}

function buildAlertEmail(row) {
    const problems = [];
    if (row.hallucination_detected) problems.push(`🔴 Alucinación detectada: ${row.hallucination_detail}`);
    if (row.frustration_handoff_ok === false) problems.push('🔴 El bot no se pausó/derivó ante un mensaje de frustración real.');
    if (row.message_latency_ms > THRESHOLDS.MESSAGE_LATENCY_DEGRADED_MS) problems.push(`🟡 Latencia de mensaje alta: ${row.message_latency_ms}ms (umbral ${THRESHOLDS.MESSAGE_LATENCY_DEGRADED_MS}ms)`);
    if (row.raw_details?.voice_agent?.ok === false) problems.push(`🟡 Pipeline de voz (Conversation Relay) falló: ${row.raw_details.voice_agent.error}`);
    if (row.supabase_latency_ms && row.supabase_latency_ms > THRESHOLDS.SUPABASE_LATENCY_DEGRADED_MS) problems.push(`🟡 Latencia de Supabase alta: ${row.supabase_latency_ms}ms (umbral ${THRESHOLDS.SUPABASE_LATENCY_DEGRADED_MS}ms)`);
    const downProviders = Object.entries(row.ai_providers || {}).filter(([, v]) => v.configured && !v.available).map(([k]) => k);
    if (downProviders.length) problems.push(`🟡 Proveedores de IA configurados pero no disponibles: ${downProviders.join(', ')}`);
    const persistentlyFailing = row.raw_details?.persistently_failing_providers || [];
    if (persistentlyFailing.length) {
        problems.push(`🔧 ${persistentlyFailing.join(', ')} lleva ${PERSISTENT_FAILURE_DAYS}+ días seguidos fallando (no un blip transitorio) -- probablemente el ID del modelo configurado quedó inválido o fue retirado por el proveedor. Revisar y, si hace falta, actualizar server/config/aiModels.js.`);
    }
    if ((row.raw_details?.low_balance_providers || []).length) problems.push(`💳 Saldo de IA por acabarse: ${row.raw_details.low_balance_providers.join(', ')} -- revisar en SuperAdmin -> Salud del Sistema -> Créditos de IA.`);
    // 21 octubre 2026: los "fantasmas" de Moltbook NUNCA van en este email --
    // pedido explícito del dueño ("no quiero que llegue a ningun mail...no
    // vayas mas por esa ruta"). El sistema se auto-corrige encolando un
    // reintento real en moltbook_agent_queue (ver runMoltbookPublishAuditTest)
    // -- el dueño lo revisa cuando quiere desde SuperAdmin, nunca por push.

    const text = `Test de estrés diario de ALEX IO -- estado: ${row.overall_status.toUpperCase()}\n\n${problems.join('\n')}\n\nVer historial completo en SuperAdmin -> Salud del Sistema.`;
    const html = `<h2>Test de estrés diario -- ${row.overall_status.toUpperCase()}</h2><ul>${problems.map(p => `<li>${p}</li>`).join('')}</ul><p>Ver historial completo en SuperAdmin -> Salud del Sistema.</p>`;
    return { subject: `⚠️ ALEX IO -- test diario: ${row.overall_status}`, text, html };
}

async function runDailyStressTest() {
    console.log('🧪 [DailyStressTest] Iniciando corrida diaria...');
    const [supabaseLatencyMs, redisLatencyMs] = await Promise.all([checkSupabaseLatency(), checkRedisLatency()]);
    const aiProviders = checkAiProvidersHealth();

    let messageLatencyMs = null, hallucination = { hallucinated: null, reason: 'no corrido' }, frustrationOk = null;
    let voiceAgent = { ok: null, latency_ms: null, error: 'no corrido' };
    try {
        messageLatencyMs = await runLatencyTest();
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Test de latencia falló:', e.message);
    }
    try {
        hallucination = await runHallucinationTest();
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Test de alucinación falló:', e.message);
        hallucination = { hallucinated: null, reason: `Falló al correr: ${e.message}` };
    }
    try {
        frustrationOk = await runFrustrationHandoffTest();
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Test de frustración falló:', e.message);
    }
    try {
        voiceAgent = await runVoiceAgentTest();
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Test del pipeline de voz falló:', e.message);
        voiceAgent = { ok: false, latency_ms: null, error: e.message };
    }
    let moltbookAudit = { ok: null, checked: 0, ghosts: [], error: 'no corrido' };
    try {
        moltbookAudit = await runMoltbookPublishAuditTest();
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Auditoría de Moltbook falló:', e.message);
        moltbookAudit = { ok: null, checked: 0, ghosts: [], error: e.message };
    }

    const downConfiguredProviders = Object.values(aiProviders).filter(p => p.configured && !p.available).length;
    const totalConfiguredProviders = Object.values(aiProviders).filter(p => p.configured).length;

    let persistentlyFailingProviders = [];
    try {
        persistentlyFailingProviders = await getPersistentlyFailingProviders(aiProviders);
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Chequeo de fallas persistentes falló:', e.message);
    }

    // Créditos de IA -- 21 agosto 2026. Solo avisa por un proveedor si el
    // dueño le cargó saldo alguna vez (loaded > 0) y le queda <15%, o si
    // el balance REAL de DeepSeek (única fuente 100% real disponible) dice
    // que se acabó -- nunca por un proveedor sin ninguna carga registrada
    // todavía (eso no es "poco saldo", es "todavía no lo trackeamos").
    let lowBalanceProviders = [];
    try {
        const aiCreditsService = require('./aiCreditsService');
        const creditsSummary = await aiCreditsService.getCreditsSummary();
        lowBalanceProviders = aiCreditsService.getLowBalanceProviders(creditsSummary);
    } catch (e) {
        console.warn('⚠️ [DailyStressTest] Chequeo de créditos de IA falló:', e.message);
    }

    let overallStatus = 'ok';
    if (hallucination.hallucinated === true || frustrationOk === false || (totalConfiguredProviders > 0 && downConfiguredProviders === totalConfiguredProviders)) {
        overallStatus = 'failed';
    } else if (
        (messageLatencyMs && messageLatencyMs > THRESHOLDS.MESSAGE_LATENCY_DEGRADED_MS) ||
        (supabaseLatencyMs && supabaseLatencyMs > THRESHOLDS.SUPABASE_LATENCY_DEGRADED_MS) ||
        voiceAgent.ok === false ||
        downConfiguredProviders > 0 ||
        lowBalanceProviders.length > 0
        // moltbookAudit.ghosts ya NO empuja el status a 'degraded' -- ver nota
        // en buildAlertEmail(). Sigue guardado en raw_details para historial.
    ) {
        overallStatus = 'degraded';
    }

    const row = {
        supabase_latency_ms: supabaseLatencyMs,
        redis_latency_ms: redisLatencyMs,
        ai_providers: aiProviders,
        message_latency_ms: messageLatencyMs,
        hallucination_detected: hallucination.hallucinated,
        hallucination_detail: hallucination.reason,
        frustration_handoff_ok: frustrationOk,
        overall_status: overallStatus,
        alert_sent: false,
        raw_details: { hallucination_transcript: hallucination.transcript || null, voice_agent: voiceAgent, low_balance_providers: lowBalanceProviders, persistently_failing_providers: persistentlyFailingProviders, moltbook_publish_audit: moltbookAudit }
    };

    let alertSent = false;
    if (overallStatus !== 'ok') {
        const emails = getConfiguredAdminEmails();
        const { subject, html, text } = buildAlertEmail(row);
        for (const to of emails) {
            const res = await sendOwnerAlertEmail({ to, subject, html, text });
            if (res.success) alertSent = true;
        }
        row.alert_sent = alertSent;
    }

    if (isSupabaseEnabled) {
        const { error } = await supabase.from('daily_stress_test_results').insert(row);
        if (error) {
            console.error('❌ [DailyStressTest] No se pudo guardar el resultado:', error.message);
        }
    }

    console.log(`🧪 [DailyStressTest] Corrida completa -- estado: ${overallStatus}${alertSent ? ' (alerta enviada)' : ''}`);
    return row;
}

module.exports = {
    runDailyStressTest,
    runHallucinationTest,
    runLatencyTest,
    runFrustrationHandoffTest,
    runVoiceAgentTest,
    runMoltbookPublishAuditTest,
    checkAiProvidersHealth,
    checkSupabaseLatency,
    checkRedisLatency,
    getPersistentlyFailingProviders,
    buildAlertEmail,
    THRESHOLDS,
    PERSISTENT_FAILURE_DAYS
};

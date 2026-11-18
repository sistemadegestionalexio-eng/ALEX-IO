/**
 * server/services/campaignQueueService.js
 *
 * Production-ready campaign message queue powered by Redis and Bull.
 * Manages rate limiting, anti-ban cooldowns via distributed locks,
 * opt-out compliance checks, and updates delivery logs in Supabase.
 */

const Queue = require('bull');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const { whatsappSockets } = require('./whatsappSaas');
const { getAdapter } = require('./adapterFactory');
const { loadInstanceConfig } = require('./instanceLoader');
const { getTemplateConfig, buildTemplateComponents } = require('./followUpAgentService');
const optOutService = require('./optOutService');
const redisService = require('./redisService');
const { createNotification } = require('./notificationService');

// --- Config de delay anti-ban, configurable por tenant + warm-up de
// línea fría (1 sep 2026, pedido explícito del dueño) ---
//
// Los defaults viven en código, no en la fila -- un tenant con
// `campaign_delay_config: {}` ya los tiene; solo las claves presentes en
// el override pisan el default correspondiente. `warmupStages` es un
// ramp escalonado: mientras `whatsapp_sessions.warmup_messages_sent`
// (contador acumulado por LÍNEA, no por campaña -- un warm-up real es
// sobre el historial del número) no supere el umbral de una etapa, se
// usa el delay de esa etapa; una vez superadas todas, la línea "se
// graduó" y cae al rango steady (el mismo 35-60s de siempre, ahora
// configurable).
const DEFAULT_DELAY_CONFIG = {
    coldLineMode: false,
    steadyMinSeconds: 35,
    steadyMaxSeconds: 60,
    warmupStages: [
        { untilMessageCount: 10, delaySeconds: 1200 }, // primeros 10 mensajes: cada 20 min
        { untilMessageCount: 25, delaySeconds: 600 },  // siguientes 15: cada 10 min
        { untilMessageCount: 50, delaySeconds: 300 },  // siguientes 25: cada 5 min
        { untilMessageCount: 100, delaySeconds: 120 }  // siguientes 50: cada 2 min
    ]
};

function mergeDelayConfig(overrides) {
    const o = overrides || {};
    const merged = {
        coldLineMode: DEFAULT_DELAY_CONFIG.coldLineMode,
        steadyMinSeconds: DEFAULT_DELAY_CONFIG.steadyMinSeconds,
        steadyMaxSeconds: DEFAULT_DELAY_CONFIG.steadyMaxSeconds,
        warmupStages: DEFAULT_DELAY_CONFIG.warmupStages
    };
    if (typeof o.coldLineMode === 'boolean') merged.coldLineMode = o.coldLineMode;
    if (Number.isFinite(o.steadyMinSeconds) && o.steadyMinSeconds > 0) merged.steadyMinSeconds = o.steadyMinSeconds;
    if (Number.isFinite(o.steadyMaxSeconds) && o.steadyMaxSeconds > 0) merged.steadyMaxSeconds = o.steadyMaxSeconds;
    if (Array.isArray(o.warmupStages) && o.warmupStages.length > 0) {
        const validStages = o.warmupStages.filter(s =>
            Number.isFinite(s?.untilMessageCount) && s.untilMessageCount > 0 &&
            Number.isFinite(s?.delaySeconds) && s.delaySeconds > 0
        );
        if (validStages.length > 0) {
            merged.warmupStages = [...validStages].sort((a, b) => a.untilMessageCount - b.untilMessageCount);
        }
    }
    return merged;
}

async function getDelayConfig(tenantId) {
    const client = supabaseAdmin || supabase;
    try {
        const { data, error } = await client
            .from('business_settings')
            .select('campaign_delay_config')
            .eq('tenant_id', tenantId)
            .maybeSingle();
        if (error) throw error;
        return mergeDelayConfig(data?.campaign_delay_config);
    } catch (e) {
        // Migración 46 puede no haber corrido todavía -- fail-safe a los
        // defaults en vez de bloquear el envío de la campaña.
        console.warn('[CampaignQueue] No se pudo leer campaign_delay_config, usando defaults:', e.message);
        return mergeDelayConfig(null);
    }
}

function randomSteadyDelayMs(config) {
    const minMs = config.steadyMinSeconds * 1000;
    const maxMs = config.steadyMaxSeconds * 1000;
    return minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs));
}

// +/-10% de jitter -- para que el ramp de warm-up no sea perfectamente
// robótico (un intervalo exacto y repetido es en sí mismo un patrón
// detectable).
function withJitter(seconds) {
    return Math.round(seconds * (0.9 + Math.random() * 0.2));
}

/**
 * Delay anti-ban real para el próximo mensaje de esta instancia. Si
 * `coldLineMode` está activo, sigue el ramp de warm-up escalonado según
 * cuántos mensajes de campaña ya mandó ESTA línea (acumulado, no por
 * campaña); si no, usa el rango steady configurado (o el default 35-60s).
 * @returns {Promise<number>} delay en milisegundos
 */
async function computeAntiBanDelay({ tenantId, instanceId }) {
    const config = await getDelayConfig(tenantId);
    if (!config.coldLineMode) {
        return randomSteadyDelayMs(config);
    }

    const client = supabaseAdmin || supabase;
    let messagesSent = 0;
    try {
        const { data, error } = await client
            .from('whatsapp_sessions')
            .select('warmup_messages_sent')
            .eq('instance_id', instanceId)
            .maybeSingle();
        if (error) throw error;
        messagesSent = data?.warmup_messages_sent || 0;
    } catch (e) {
        console.warn(`[CampaignQueue] No se pudo leer warmup_messages_sent de ${instanceId}, asumiendo línea recién arrancada:`, e.message);
    }

    // Fire-and-forget, mismo patrón que aiCostTracker.trackAIUsage() --
    // nunca debe retrasar ni romper el envío del mensaje real.
    //
    // 18 nov 2026 (A18, tanda 2 -- encontrado al reconciliar el guard
    // test, no estaba en el audit original): el catch de abajo nunca
    // podía correr ante un error de Postgrest (RLS, columna) -- el
    // cliente de Supabase resuelve {error}, no rechaza la promesa.
    // Severidad baja (el contador de warmup se queda corto, el ramp
    // anti-ban es más conservador de lo necesario, no hay riesgo de
    // plata ni de reenvío), pero mismo patrón, mismo fix.
    setImmediate(async () => {
        try {
            const { error: warmupErr } = await client.from('whatsapp_sessions')
                .update({ warmup_messages_sent: messagesSent + 1 })
                .eq('instance_id', instanceId);
            if (warmupErr) throw warmupErr;
        } catch (e) {
            console.error(`[CampaignQueue] No se pudo incrementar warmup_messages_sent de ${instanceId}:`, {
                message: e?.message, code: e?.code, details: e?.details, hint: e?.hint
            });
        }
    });

    const stage = config.warmupStages.find(s => messagesSent < s.untilMessageCount);
    if (!stage) {
        // Superó todas las etapas -- la línea "se graduó", ritmo normal.
        return randomSteadyDelayMs(config);
    }
    return withJitter(stage.delaySeconds) * 1000;
}

// --- Tope diario de destinatarios únicos para canales OFICIALES (YCloud/
// Meta/360dialog/Telnyx WhatsApp -- todo lo que no sea Baileys), 22 oct
// 2026, pedido explícito del dueño ANTES de terminar de cargar
// credenciales reales ---
//
// Meta's WhatsApp Business Platform arranca en 250 clientes ÚNICOS por
// ventana móvil de 24hs (confirmado contra developers.facebook.com, no
// una suposición) -- compartido por todo el portfolio de negocio del
// tenant, sube a 2.000/10.000/100.000 con verificación + buen
// comportamiento. Pasarse de ese límite de verdad arriesga la quality
// rating del número -- este guardrail evita que una campaña grande
// queme el número desde el primer día, mucho antes de que el dueño
// termine de cargar las credenciales reales en Meta/YCloud.
//
// A diferencia del anti-ban de Baileys (que pacea el RITMO de envío),
// esto es un tope de VOLUMEN -- cuenta destinatarios únicos reales de
// las últimas 24hs reales (no "hoy calendario"), vía campaign_jobs
// (que ya audita TODO envío de tipo campaña -- broadcast normal,
// Closer Mode, y el Agente de Seguimiento, sección 22/95 -- Meta cuenta
// los 3 contra el mismo tier, así que el guardrail tiene que verlos
// juntos, no solo los de esta cola).
const DEFAULT_OFFICIAL_CHANNEL_DAILY_CAP = 200;

async function getOfficialChannelDailyCap(tenantId) {
    const client = supabaseAdmin || supabase;
    try {
        const { data, error } = await client
            .from('business_settings')
            .select('official_channel_daily_cap')
            .eq('tenant_id', tenantId)
            .maybeSingle();
        if (error) throw error;
        const cap = data?.official_channel_daily_cap;
        return Number.isFinite(cap) && cap > 0 ? cap : DEFAULT_OFFICIAL_CHANNEL_DAILY_CAP;
    } catch (e) {
        // Migración 72 puede no haber corrido todavía -- fail-safe al
        // default conservador en vez de bloquear el envío por completo.
        console.warn('[CampaignQueue] No se pudo leer official_channel_daily_cap, usando default:', e.message);
        return DEFAULT_OFFICIAL_CHANNEL_DAILY_CAP;
    }
}

/**
 * Confirma si se puede mandar un mensaje de campaña más por un canal
 * OFICIAL sin pasarse del tope diario real de Meta. No bloquea si el
 * destinatario YA fue contactado en las últimas 24hs (no suma como
 * cliente único nuevo contra el tier).
 * @returns {Promise<{allowed: boolean, uniqueRecipientsLast24h: number, cap: number}>}
 */
async function checkOfficialChannelDailyCap({ tenantId, instanceId, recipientPhone }) {
    const cap = await getOfficialChannelDailyCap(tenantId);
    const client = supabaseAdmin || supabase;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    try {
        const { data, error } = await client
            .from('campaign_jobs')
            .select('user_phone')
            .eq('instance_id', instanceId)
            .eq('status', 'sent')
            .gte('sent_at', since);
        if (error) throw error;

        const uniquePhones = new Set((data || []).map(r => r.user_phone));
        const alreadyContacted = uniquePhones.has(String(recipientPhone).replace(/\D/g, ''));

        if (alreadyContacted || uniquePhones.size < cap) {
            return { allowed: true, uniqueRecipientsLast24h: uniquePhones.size, cap };
        }
        return { allowed: false, uniqueRecipientsLast24h: uniquePhones.size, cap };
    } catch (e) {
        // Esto NO es el caso "migración 72 sin correr" (eso ya cae al
        // default más arriba, en getOfficialChannelDailyCap) -- acá la
        // propia consulta de conteo falló de verdad. Dado que el objetivo
        // explícito de este guardrail es "no quemar el número", fail
        // CLOSED en producción (mismo criterio ya usado en redisLock.js
        // para locks de producción) -- más vale frenar un envío de más
        // que mandar a ciegas sin saber cuántos únicos ya se contactaron.
        // En dev, fail-open para no trabar pruebas locales por un .env
        // incompleto.
        const isProd = process.env.NODE_ENV === 'production';
        console.warn(`[CampaignQueue] No se pudo verificar el tope diario de Meta (fail-${isProd ? 'closed' : 'open'} en ${isProd ? 'producción' : 'dev'}):`, e.message);
        return { allowed: !isProd, uniqueRecipientsLast24h: 0, cap };
    }
}

// Create the Bull Queue for campaigns
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const campaignQueue = new Queue('campaigns', REDIS_URL, {
    defaultJobOptions: {
        attempts: 3,
        backoff: {
            type: 'exponential',
            delay: 10000 // retry after 10s, doubling each time
        },
        removeOnComplete: true,
        removeOnFail: false
    }
});

// 17 nov 2026 (CP5): sin esto, un job que muere antes de llegar al
// try/catch de envío (ej. el throw de "deferred" de CP1, "Instance config
// not found", "CONECTOR_OCUPADO") agota los reintentos de Bull y la fila
// queda en 'pending'/'deferred' PARA SIEMPRE -- no es solo cosmético: Bull
// puede devolver un job 'stalled' a la cola al reiniciar, y si la fila
// sigue como si nunca se hubiera intentado, el worker puede volver a
// mandarlo (puerta de entrada real al duplicado de CP2).
//
// Dos caminos agotan los reintentos en Bull y ambos emiten 'failed' (
// confirmado leyendo node_modules/bull/lib/commands/moveStalledJobsToWait-7.lua
// y queue.js:moveUnlockedJobsToWait -- NO hay un 'stalled' terminal
// separado, 'stalled' solo se emite para el caso recuperable que Bull
// reencola solo):
//   1. Las `attempts` normales se agotan -> job.attemptsMade >= opts.attempts.
//   2. El job quedó "stalled" (worker murió a mitad de proceso -- deploy,
//      OOM) más veces que maxStalledCount -> Bull lo falla directo con el
//      mensaje fijo "job stalled more than allowable limit", SIN pasar
//      por job.attemptsMade en absoluto.
// Por eso el chequeo cubre los dos, no solo attemptsMade.
//
// Restringido a los estados que NO son finales todavía (nunca pisa
// 'sent'/'skipped', que sí reflejan lo que pasó de verdad).
async function finalizePermanentlyFailedCampaignJob(job, err) {
    const jobId = job?.data?.id;
    if (!jobId) return;
    const stalledOut = /stalled more than allowable limit/i.test(err?.message || '');
    const exhausted = job.attemptsMade >= (job.opts?.attempts || 1);
    if (!stalledOut && !exhausted) return; // Bull todavía va a reintentar -- no tocar nada

    try {
        const client = supabaseAdmin || supabase;
        const { error } = await client
            .from('campaign_jobs')
            .update({
                status: 'failed',
                error_message: (stalledOut ? 'Worker murió a mitad de proceso (stalled): ' : 'Reintentos agotados: ') + (err?.message || 'motivo desconocido').substring(0, 180)
            })
            .eq('id', jobId)
            .in('status', ['pending', 'deferred']);
        if (error) throw error;
        await updateCampaignProgress(job.data.campaignId, job.data.tenantId);
    } catch (e) {
        console.error(`❌ [CampaignQueue] No se pudo finalizar el job ${jobId} tras agotar reintentos:`, e.message);
    }
}
campaignQueue.on('failed', finalizePermanentlyFailedCampaignJob);
campaignQueue.on('stalled', (job) => {
    // No es terminal todavía -- Bull ya lo reencola solo. Solo logueo para
    // tener visibilidad si empieza a pasar seguido (síntoma de un worker
    // que se cae, no del código de este job puntual).
    console.warn(`⚠️ [CampaignQueue] Job ${job?.data?.id} quedó 'stalled' (worker murió a mitad de proceso). Bull lo reencola; si supera maxStalledCount, 'failed' lo finaliza.`);
});

// Configure Queue Processor with concurrency
// Concurrency = 5 allows sending messages for up to 5 different sessions in parallel,
// while individual session locking ensures sequential anti-ban throttling.
campaignQueue.process(5, async (job) => {
    const { id: jobId, tenantId, campaignId, instanceId, recipient, message, mediaUrl, mediaType, isTemplate } = job.data;
    const client = supabaseAdmin || supabase;

    // Idempotency check: prevent duplicate deliveries on concurrent attempts
    try {
        const { data: jobDb } = await client
            .from('campaign_jobs')
            .select('status')
            .eq('id', jobId)
            .single();

        if (jobDb && (jobDb.status === 'sent' || jobDb.status === 'skipped')) {
            console.log(`ℹ️ [CampaignQueue] Job ${jobId} already processed with status ${jobDb.status}. Skipping.`);
            return { status: jobDb.status, skipped: true };
        }
    } catch (e) {
        console.warn(`⚠️ [CampaignQueue] Idempotency check failed for job ${jobId}:`, e.message);
    }

    console.log(`📥 [CampaignQueue] Processing job ${job.id} for recipient +${recipient.phone}`);

    // 1. Opt-out check
    // 17 nov 2026 (CP1, ampliado): failClosed -- si no se puede verificar
    // el opt-out, el job queda 'deferred' (visible en el panel como error
    // de base, no como éxito ni como skip real) y se tira para que Bull lo
    // reintente con su backoff ya configurado -- nunca se manda "igual".
    let optedOut;
    try {
        optedOut = await optOutService.isOptedOut(tenantId, 'whatsapp', recipient.phone, { failClosed: true });
    } catch (e) {
        // 18 nov 2026 (A18, tanda 2): este update nunca chequeaba su PROPIO
        // error (distinto del `e` que sigue abajo) -- si la escritura de
        // 'deferred' fallaba, esa falla desaparecía en silencio total; lo
        // único que sobrevivía era el `throw e` de la verificación de
        // opt-out original. Se loguea aparte, sin cambiar que siempre se
        // tira `e` (Bull debe reintentar igual).
        const { error: deferredErr } = await client.from('campaign_jobs').update({ status: 'deferred', error_message: `Opt-out no verificable: ${e.message}` }).eq('id', jobId);
        if (deferredErr) {
            console.error(`❌ [CampaignQueue] No se pudo marcar 'deferred' el job ${jobId} (opt-out no verificable):`, {
                message: deferredErr.message, code: deferredErr.code, details: deferredErr.details, hint: deferredErr.hint
            });
        }
        throw e;
    }
    if (optedOut) {
        console.log(`🚫 [CampaignQueue] Skipping opted-out recipient +${recipient.phone}`);
        // 18 nov 2026 (A18, tanda 2): antes, si este update fallaba, el job
        // igual devolvía {status:'skipped'} como si hubiera quedado
        // registrado -- Bull lo da por terminado (removeOnComplete) y la
        // fila queda 'pending' para siempre, sin reintento posible. No
        // mandar nada es seguro reintentar (nunca se le escribe al
        // destinatario real), así que se tira para que Bull reintente en
        // vez de fingir éxito.
        const { error: skipErr } = await client.from('campaign_jobs').update({
            status: 'skipped',
            error_message: 'Opted-Out (STOP/SALIR)'
        }).eq('id', jobId);
        if (skipErr) throw skipErr;

        await updateCampaignProgress(campaignId, tenantId);
        return { status: 'skipped', reason: 'opt_out' };
    }

    // 2. Resolve instance configuration
    // 21 agosto 2026: acá vivía una función local `getInstanceConfig()`
    // (idéntica, copy-pasteada, a la de leadsAndBroadcast.js) que leía
    // `bot_configs.channel` -- columna que nunca existió (la migración
    // real agregó `provider`, no `channel`) -- así que su fallback (usado
    // cuando el mapa en memoria no tenía la instancia, típicamente justo
    // después de un reinicio) siempre resolvía 'baileys' sin importar el
    // proveedor real, y encima nunca desencriptaba credenciales
    // (config.credentials quedaba undefined) -- getAdapter() para
    // cualquier proveedor no-baileys fallaba en silencio en ese escenario.
    // loadInstanceConfig() (instanceLoader.js) es el resolver real ya
    // usado por followUpAgentService.js/messageRouter.js: lee
    // whatsapp_sessions.provider (la fuente de verdad real) y desencripta
    // credentials_encrypted en config.credentials, la forma exacta que
    // getAdapter() espera para cada proveedor.
    const config = await loadInstanceConfig(instanceId, tenantId);
    if (!config) {
        throw new Error(`Instance config not found for ${instanceId}`);
    }

    // 3. Rate-Limit / Anti-Ban Lock (Sequential delay per WhatsApp instance)
    const provider = config.provider || 'baileys';
    if (provider === 'baileys') {
        const delay = await computeAntiBanDelay({ tenantId, instanceId });
        const lockKey = `campaign_lock:${instanceId}`;
        
        let acquired = false;
        let lockAttempts = 0;
        
        // Wait loop: try to acquire lock for 35-60s cooldown
        // If locked by another worker processing this session, wait and retry.
        while (!acquired && lockAttempts < 24) { // retry for up to 4 minutes
            acquired = await redisService.acquireLock(lockKey, delay);
            if (!acquired) {
                console.log(`⏳ [CampaignQueue] Instance ${instanceId} is locked. Retrying lock in 10s...`);
                await new Promise(r => setTimeout(r, 10000));
                lockAttempts++;
            }
        }

        if (!acquired) {
            console.log(`⚠️ [CampaignQueue] Lock acquisition timeout for instance ${instanceId}. Delaying job.`);
            throw new Error('CONECTOR_OCUPADO: No se pudo obtener el bloqueo de envío.');
        }
    } else {
        // 3.5. Tope diario de destinatarios únicos (canales oficiales
        // Meta/YCloud/360dialog/Telnyx -- Baileys no pasa por acá, no
        // tiene este tipo de límite). Ver DEFAULT_OFFICIAL_CHANNEL_DAILY_CAP
        // más arriba para el porqué del número.
        const rawRecipientPhone = String(recipient.phone).replace(/\D/g, '');
        const capCheck = await checkOfficialChannelDailyCap({ tenantId, instanceId, recipientPhone: rawRecipientPhone });
        if (!capCheck.allowed) {
            console.warn(`🛑 [CampaignQueue] Tope diario de Meta alcanzado para ${instanceId} (${capCheck.uniqueRecipientsLast24h}/${capCheck.cap} destinatarios únicos en 24hs). Saltando job ${jobId}.`);
            // 18 nov 2026 (A18, tanda 2): mismo patrón que el skip de
            // opt-out -- no mandar nada es seguro reintentar, así que se
            // tira en vez de devolver éxito si esta escritura falla.
            const { error: capSkipErr } = await client.from('campaign_jobs').update({
                status: 'skipped',
                error_message: `Tope diario de Meta alcanzado (${capCheck.uniqueRecipientsLast24h}/${capCheck.cap} destinatarios únicos en 24hs). Se reintenta cuando la ventana rote.`
            }).eq('id', jobId);
            if (capSkipErr) throw capSkipErr;

            // Avisar una sola vez por campaña, no un mail por cada job
            // saltado (podrían ser decenas) -- se chequea si ya existe
            // otro job de esta misma campaña con el mismo motivo antes de
            // notificar de nuevo.
            try {
                const { count } = await client
                    .from('campaign_jobs')
                    .select('id', { count: 'exact', head: true })
                    .eq('campaign_id', campaignId)
                    .eq('status', 'skipped')
                    .ilike('error_message', 'Tope diario de Meta alcanzado%');
                if ((count || 0) <= 1) {
                    createNotification({
                        tenantId,
                        type: 'official_channel_cap_reached',
                        title: '🛑 Tope diario de WhatsApp alcanzado',
                        message: `Tu línea oficial llegó a ${capCheck.cap} destinatarios únicos en las últimas 24hs -- Meta limita las cuentas nuevas a 250/día para proteger la reputación del número. El resto de la campaña se reintenta automáticamente cuando la ventana de 24hs rote.`,
                        link: 'campaigns'
                    });
                }
            } catch (notifyErr) {
                console.warn('[CampaignQueue] No se pudo chequear/mandar la notificación de tope diario:', notifyErr.message);
            }

            await updateCampaignProgress(campaignId, tenantId);
            return { status: 'skipped', reason: 'official_channel_daily_cap' };
        }
    }

    // 4. Send Message via adapter
    try {
        const adapter = getAdapter(config, whatsappSockets);
        if (!adapter) throw new Error('No se pudo inicializar el conector de la plataforma');

        const rawPhone = String(recipient.phone).replace(/\D/g, '');

        // Variable replacement
        const personalizedMsg = message
            .replace(/{nombre}/gi, recipient.name || 'cliente')
            .replace(/{telefono}/gi, recipient.phone || '')
            .replace(/{bot}/gi, config.companyName || 'nuestro bot')
            .replace(/{etiqueta}/gi, recipient.tag || '')
            .replace(/{temperatura}/gi, recipient.temp || '');

        // 21 agosto 2026: `isTemplate` se guardaba en cada job pero nunca se
        // leía acá -- toda campaña se mandaba como texto libre sin importar
        // el checkbox "¿Es un Template oficial?" del frontend, así que un
        // envío marcado como template a un contacto fuera de la ventana de
        // 24hs de Meta/360dialog se rechazaba en destino sin ningún aviso
        // claro. Reusa el mismo catálogo de templates ya configurado por
        // tenant para el Agente de Seguimiento (reengagementTemplate,
        // misma categoría MARKETING -- "Hola {{1}}, en {{2}} todavía
        // tenemos lugar para vos...") en vez de inventar un mecanismo
        // nuevo. Baileys no pasa por la API oficial de Meta, así que
        // isTemplate no le aplica -- sigue mandando texto libre siempre.
        if (isTemplate && provider !== 'baileys') {
            const tplConfig = await getTemplateConfig(tenantId, new Map());
            if (!tplConfig.reengagementTemplate) {
                // 18 nov 2026 (A18, tanda 2): mismo patrón -- no mandar nada
                // es seguro reintentar, se tira si esta escritura falla en
                // vez de devolver éxito con la fila sin actualizar.
                const { error: tplSkipErr } = await client.from('campaign_jobs').update({
                    status: 'skipped',
                    error_message: 'Marcado como Template pero el tenant no tiene whatsapp_template_reengagement_name configurado en business_settings.'
                }).eq('id', jobId);
                if (tplSkipErr) throw tplSkipErr;
                console.warn(`⚠️ [CampaignQueue] Job ${jobId}: sin template de re-enganche configurado para este tenant. Saltando en vez de mandar texto libre que Meta rechazaría.`);
                await updateCampaignProgress(campaignId, tenantId);
                return { status: 'skipped', reason: 'template_not_configured' };
            }
            const components = buildTemplateComponents([recipient.name || 'cliente', config.companyName || 'nuestro negocio']);
            if (typeof adapter.sendTemplateMessage === 'function') {
                await adapter.sendTemplateMessage(rawPhone, tplConfig.reengagementTemplate, components, tplConfig.language);
            } else if (typeof adapter.sendTemplate === 'function') {
                await adapter.sendTemplate(rawPhone, tplConfig.reengagementTemplate, tplConfig.language, components);
            } else {
                throw new Error('El conector no soporta el envío de templates.');
            }
        } else {
            await adapter.sendMessage(rawPhone, personalizedMsg, { mediaUrl, mediaType });
        }

        // Update campaign_jobs log
        //
        // 18 nov 2026 (A18, tanda 2): el caso más delicado del lote -- el
        // mensaje YA se mandó de verdad (adapter.sendMessage ya resolvió
        // arriba). Si este update falla, NO se puede tirar el error: Bull
        // reintentaría el job entero, lo que manda el mismo mensaje OTRA
        // VEZ al destinatario real (la puerta de duplicado de CP2 que el
        // comentario del tope de arriba ya menciona). Tampoco puede
        // quedar en silencio -- sin esto, la fila queda 'pending' para
        // siempre (Bull la da por terminada, removeOnComplete, así que
        // CP5 tampoco la reconcilia nunca, porque esa reconciliación solo
        // corre sobre 'failed'). Se loguea fuerte Y se avisa por
        // notificación real -- un mensaje enviado que no quedó registrado
        // necesita ojos humanos, no otro intento automático.
        const { error: sentErr } = await client.from('campaign_jobs').update({
            status: 'sent',
            sent_at: new Date().toISOString(),
            attempts: job.attemptsMade + 1,
            last_attempt_at: new Date().toISOString()
        }).eq('id', jobId);
        if (sentErr) {
            console.error(`❌ [CampaignQueue] Mensaje ENVIADO a +${recipient.phone} pero no se pudo marcar 'sent' en campaign_jobs (jobId=${jobId}) -- la fila puede quedar 'pending' para siempre:`, {
                message: sentErr.message, code: sentErr.code, details: sentErr.details, hint: sentErr.hint
            });
            try {
                createNotification({
                    tenantId,
                    type: 'campaign_job_log_failed',
                    title: '⚠️ Mensaje enviado sin registrar',
                    message: `Un mensaje de campaña se envió a +${recipient.phone} pero no se pudo actualizar su estado en la base (job ${jobId}). Revisar manualmente -- no se reintenta solo para evitar un envío duplicado.`,
                    link: 'campaigns'
                });
            } catch (notifyErr) {
                console.warn('[CampaignQueue] No se pudo mandar la notificación de log de envío fallido:', notifyErr.message);
            }
        }

        console.log(`✅ [CampaignQueue] Message sent successfully to +${recipient.phone}`);
    } catch (err) {
        console.error(`❌ [CampaignQueue] Failed to send message to +${recipient.phone}:`, err.message);
        
        // On last attempt, set status as failed
        if (job.attemptsMade >= job.opts.attempts - 1) {
            // 18 nov 2026 (A18, tanda 2): el `throw err` de abajo corre
            // SIEMPRE, así que Bull igual dispara 'failed' y
            // finalizePermanentlyFailedCampaignJob() (CP5) termina
            // marcando la fila -- hay red de contención. Se agrega el
            // chequeo igual, por visibilidad: sin loguearlo, nadie se
            // entera de que ESTA escritura puntual también falló.
            const { error: failedErr } = await client.from('campaign_jobs').update({
                status: 'failed',
                error_message: err.message.substring(0, 200),
                attempts: job.attemptsMade + 1,
                last_attempt_at: new Date().toISOString()
            }).eq('id', jobId);
            if (failedErr) {
                console.error(`❌ [CampaignQueue] No se pudo marcar 'failed' el job ${jobId} (CP5 lo reconcilia igual via el evento 'failed' de Bull):`, {
                    message: failedErr.message, code: failedErr.code, details: failedErr.details, hint: failedErr.hint
                });
            }
        }

        throw err; // Propagate error for Bull retry mechanism
    } finally {
        // Update the main campaign statistics
        await updateCampaignProgress(campaignId, tenantId);
    }
});

/**
 * Aggregates campaign progress and updates the campaigns table in Supabase.
 */
async function updateCampaignProgress(campaignId, tenantId) {
    const client = supabaseAdmin || supabase;
    try {
        const { data: jobs, error } = await client
            .from('campaign_jobs')
            .select('status')
            .eq('campaign_id', campaignId);

        if (error) throw error;

        const total = jobs.length;
        const sent = jobs.filter(j => j.status === 'sent').length;
        const failed = jobs.filter(j => j.status === 'failed').length;
        const skipped = jobs.filter(j => j.status === 'skipped').length;

        const processed = sent + failed + skipped;
        const isFinished = processed === total;

        // Leído ANTES del upsert para detectar la transición a "finished"
        // -- este método se llama después de CADA job de la campaña
        // (potencialmente cientos de veces), así que sin esto se generaría
        // una notificación por cada poll en vez de una sola vez real.
        const { data: existingCampaign } = await client
            .from('campaigns')
            .select('status')
            .eq('id', campaignId)
            .maybeSingle();
        const wasAlreadyFinished = existingCampaign?.status === 'finished';

        // 18 nov 2026 (A18, tanda 2): nunca chequeaba `error` -- el catch
        // genérico de esta función (más abajo) lo cubre ahora que se tira.
        const { error: upsertErr } = await client.from('campaigns').upsert({
            id: campaignId,
            tenant_id: tenantId,
            sent: sent,
            failed: failed,
            status: isFinished ? 'finished' : 'running'
        }, { onConflict: 'id' });
        if (upsertErr) throw upsertErr;

        if (isFinished && !wasAlreadyFinished) {
            createNotification({
                tenantId,
                type: 'campaign_finished',
                title: '📣 Campaña finalizada',
                message: `${sent} mensaje${sent === 1 ? '' : 's'} enviado${sent === 1 ? '' : 's'}${failed > 0 ? `, ${failed} fallido${failed === 1 ? '' : 's'}` : ''} de ${total} destinatario${total === 1 ? '' : 's'}.`,
                link: 'campaigns'
            });
        }

        console.log(`📊 [CampaignProgress] Campaign ${campaignId}: ${processed}/${total} processed (Sent: ${sent}, Failed: ${failed}, Skipped: ${skipped})`);
    } catch (e) {
        // 18 nov 2026 (A18, tanda 2): logueaba solo e.message -- un error
        // de Postgrest trae code/details/hint aparte, y el upsert de
        // `campaigns` de arriba ahora tira ese detalle completo al fallar.
        console.error(`❌ [CampaignProgress] Error updating progress for ${campaignId}:`, {
            message: e.message, code: e.code, details: e.details, hint: e.hint
        });
    }
}

/**
 * Enqueues a message for campaign dispatching.
 */
async function enqueueCampaignMessage(tenantId, campaignId, instanceId, recipient, message, mediaUrl, mediaType, isTemplate) {
    const client = supabaseAdmin || supabase;

    // 1. Create a log row in campaign_jobs
    const { data: jobRow, error: dbErr } = await client
        .from('campaign_jobs')
        .insert({
            tenant_id: tenantId,
            campaign_id: campaignId,
            instance_id: instanceId,
            user_phone: String(recipient.phone).replace(/\D/g, ''),
            message: message,
            channel: 'whatsapp',
            status: 'pending'
        })
        .select()
        .single();

    if (dbErr) {
        throw new Error(`Failed to create campaign job in database: ${dbErr.message}`);
    }

    // 2. Add to Bull queue
    await campaignQueue.add('send-campaign', {
        id: jobRow.id,
        tenantId,
        campaignId,
        instanceId,
        recipient,
        message,
        mediaUrl,
        mediaType,
        isTemplate
    });
}

module.exports = {
    campaignQueue,
    enqueueCampaignMessage,
    DEFAULT_DELAY_CONFIG,
    mergeDelayConfig,
    getDelayConfig,
    computeAntiBanDelay,
    DEFAULT_OFFICIAL_CHANNEL_DAILY_CAP,
    getOfficialChannelDailyCap,
    checkOfficialChannelDailyCap
};

/**
 * server/services/dialerQueueService.js
 *
 * Fase C del dialer saliente de IA -- cola de llamadas, mismo patrón de
 * Bull/Redis ya usado por campaignQueueService.js, pero llamando a
 * initiateOutboundCall() (llamada telefónica real) en vez de mandar un
 * mensaje. Concurrencia baja a propósito (3, configurable) -- Telnyx
 * cobra por minuto real de llamada, no tiene sentido ni es seguro marcar
 * todo a la vez como si fuera un mensaje de texto.
 *
 * Respeta: opt_outs (channel='phone', separado del opt-out de WhatsApp --
 * son canales de consentimiento distintos), y horario permitido (8am-20hs
 * hora local del tenant -- especialmente importante para cobranzas, que
 * varios países de LatAm regulan por ley el horario de contacto).
 */
const Queue = require('bull');
const { supabase, supabaseAdmin } = require('./supabaseClient');
const optOutService = require('./optOutService');
const { initiateOutboundCall } = require('./outboundDialerService');
const { createNotification } = require('./notificationService');

const db = () => supabaseAdmin || supabase;
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const DIALER_CALL_CONCURRENCY = parseInt(process.env.DIALER_CALL_CONCURRENCY, 10) || 3;

const dialerQueue = new Queue('dialer-calls', REDIS_URL, {
    defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 30000 },
        removeOnComplete: true,
        removeOnFail: false
    }
});

// Mismo criterio simple ya usado en reminderService.js (cache corta por
// tenant, se re-lee en cada corrida) -- duplicada acá en vez de importar
// para no acoplar este módulo a los exports internos de un archivo que
// no la expone hoy.
const tzCache = new Map();
async function getTenantTimezone(tenantId) {
    if (tzCache.has(tenantId)) return tzCache.get(tenantId);
    const { data } = await db().from('business_settings').select('timezone').eq('tenant_id', tenantId).maybeSingle();
    const tz = data?.timezone || 'America/Mexico_City';
    tzCache.set(tenantId, tz);
    return tz;
}

async function isWithinAllowedCallHours(tenantId) {
    const tz = await getTenantTimezone(tenantId);
    try {
        const hourStr = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: tz }).format(new Date());
        const hour = parseInt(hourStr, 10);
        return hour >= 8 && hour < 20;
    } catch (e) {
        // Timezone inválida guardada -- no bloquear la campaña por eso,
        // pero loguear para que se corrija.
        console.warn(`[DialerQueue] Timezone inválida para tenant ${tenantId.substring(0, 8)}...: ${tz}`, e.message);
        return true;
    }
}

// 17 nov 2026 (CP5): mismo fix que campaignQueueService.js -- sin esto,
// un job que muere antes de actualizar dialer_call_log (deferred de CP1,
// o cualquier throw temprano) agota los reintentos de Bull y la fila
// queda sin estado final para siempre, con el mismo riesgo de que un
// reinicio la vuelva a tomar y marque (o intente llamar) dos veces.
// Mismo chequeo doble que en campaigns: attempts agotados O Bull lo dio
// por "stalled more than allowable limit" (confirmado contra
// node_modules/bull/lib/commands/moveStalledJobsToWait-7.lua -- ese caso
// emite 'failed' directo, nunca pasa por job.attemptsMade).
// NO incluye 'initiated' en los estados sobreescribibles: ese valor ya
// se trata como "no reprocesar" en el idempotency check de abajo (línea
// ~69) -- cambiar ese criterio es otro ítem, no este.
async function finalizePermanentlyFailedDialerJob(job, err) {
    const callId = job?.data?.callId;
    if (!callId) return;
    const stalledOut = /stalled more than allowable limit/i.test(err?.message || '');
    const exhausted = job.attemptsMade >= (job.opts?.attempts || 1);
    if (!stalledOut && !exhausted) return;

    try {
        const client = db();
        const { error } = await client
            .from('dialer_call_log')
            .update({
                status: 'failed',
                outcome: {
                    type: 'failed',
                    reason: stalledOut ? 'worker_stalled' : 'retries_exhausted',
                    detail: (err?.message || 'motivo desconocido').substring(0, 180)
                }
            })
            .eq('id', callId)
            .in('status', ['pending', 'deferred']);
        if (error) throw error;
    } catch (e) {
        console.error(`❌ [DialerQueue] No se pudo finalizar el call_log ${callId} tras agotar reintentos:`, e.message);
    }
}
dialerQueue.on('failed', finalizePermanentlyFailedDialerJob);
dialerQueue.on('stalled', (job) => {
    console.warn(`⚠️ [DialerQueue] Job de llamada ${job?.data?.callId} quedó 'stalled'. Bull lo reencola; si supera maxStalledCount, 'failed' lo finaliza.`);
});

// Usa dialer_call_log (creada por esta misma feature) como registro del
// job en vez de campaign_jobs -- esa tabla exige `message`/`instance_id`
// NOT NULL, pensados para campañas de texto, no calzan con una llamada.
dialerQueue.process(DIALER_CALL_CONCURRENCY, async (job) => {
    const { callId, tenantId, campaignId, scriptType, toPhone, leadId, collectionsAccountId } = job.data;
    const client = db();

    const { data: jobRow } = await client.from('dialer_call_log').select('status').eq('id', callId).maybeSingle();
    if (jobRow && ['initiated', 'answered', 'completed', 'skipped'].includes(jobRow.status)) {
        return { status: jobRow.status, skipped: true };
    }

    // 17 nov 2026 (CP1, ampliado): el dialer es el caso más delicado --
    // canal 'phone', con TCPA y listas de no-llamar de por medio. failClosed
    // -- si no se puede verificar, el job NO se marca en silencio ni se
    // marca con un éxito falso. Queda 'deferred' (requiere migración 82)
    // y se tira para que Bull lo reintente con su backoff ya configurado.
    let optedOut;
    try {
        optedOut = await optOutService.isOptedOut(tenantId, 'phone', toPhone, { failClosed: true });
    } catch (e) {
        // 18 nov 2026 (A18, tanda 2): este update nunca chequeaba su
        // PROPIO error (distinto del `e` de abajo) -- se loguea aparte,
        // sin cambiar que siempre se tira `e` (Bull debe reintentar igual,
        // y acá todavía no se hizo ninguna llamada real).
        const { error: deferredErr } = await client.from('dialer_call_log').update({ status: 'deferred', outcome: { type: 'deferred', reason: 'optout_check_failed', detail: e.message } }).eq('id', callId);
        if (deferredErr) {
            console.error(`❌ [DialerQueue] No se pudo marcar 'deferred' el call_log ${callId} (opt-out no verificable):`, {
                message: deferredErr.message, code: deferredErr.code, details: deferredErr.details, hint: deferredErr.hint
            });
        }
        throw e;
    }
    if (optedOut) {
        // 18 nov 2026 (A18, tanda 2): antes devolvía éxito aunque este
        // update fallara -- Bull da el job por terminado
        // (removeOnComplete) y la fila queda 'pending' para siempre, sin
        // reintento posible. Todavía no se hizo ninguna llamada real acá,
        // así que reintentar es seguro -- se tira en vez de fingir éxito.
        const { error: skipErr } = await client.from('dialer_call_log').update({ status: 'skipped', outcome: { type: 'skipped', reason: 'opt_out' } }).eq('id', callId);
        if (skipErr) throw skipErr;
        return { status: 'skipped', reason: 'opt_out' };
    }

    if (!(await isWithinAllowedCallHours(tenantId))) {
        // Reintenta más tarde en vez de descartar -- Bull ya tiene backoff,
        // pero acá el motivo es horario, no un error real.
        throw new Error('OUTSIDE_ALLOWED_CALL_HOURS');
    }

    // initiateOutboundCall() ya inserta SU PROPIA fila en dialer_call_log
    // (ver outboundDialerService.js) -- acá se marca la fila placeholder
    // creada por enqueueCall() como 'skipped' y se deja que la real quede
    // como el registro vigente, para no duplicar filas de la misma llamada.
    const result = await initiateOutboundCall({ tenantId, toPhone, campaignId, scriptType, leadId, collectionsAccountId });
    // 18 nov 2026 (A18, tanda 2): el sitio más delicado del lote. Si
    // result.initiated es true, YA SE HIZO una llamada telefónica real
    // (Telnyx) antes de esta línea -- si este update falla y se tira, Bull
    // reintenta el job ENTERO, lo que vuelve a llamar al mismo número
    // (peor que un mensaje duplicado: cuesta dinero real por minuto y
    // puede ser una segunda llamada real no deseada, riesgo TCPA). Si
    // result.initiated es false, no se hizo ninguna llamada -- ahí sí es
    // seguro tirar y dejar que Bull reintente.
    const { error: updateErr } = await client.from('dialer_call_log').update({
        status: result.initiated ? 'skipped' : 'failed',
        outcome: { type: result.initiated ? 'superseded_by_real_call_log' : 'failed', reason: result.reason || null }
    }).eq('id', callId);
    if (updateErr) {
        console.error(`❌ [DialerQueue] No se pudo actualizar el placeholder ${callId} (initiated=${result.initiated}):`, {
            message: updateErr.message, code: updateErr.code, details: updateErr.details, hint: updateErr.hint
        });
        if (result.initiated) {
            // Ya se llamó de verdad -- no se puede reintentar sin riesgo
            // de llamar dos veces. Se loguea fuerte + se notifica; queda
            // para revisión manual, no para un intento automático.
            try {
                createNotification({
                    tenantId,
                    type: 'dialer_call_log_failed',
                    title: '⚠️ Llamada realizada sin registrar',
                    message: `Se llamó a ${toPhone} pero no se pudo actualizar el placeholder del job (callId ${callId}). Revisar manualmente -- no se reintenta solo para evitar llamar dos veces.`,
                    link: 'dialer'
                });
            } catch (notifyErr) {
                console.warn('[DialerQueue] No se pudo mandar la notificación de placeholder sin actualizar:', notifyErr.message);
            }
        } else {
            throw updateErr;
        }
    }

    return result;
});

async function enqueueCall({ tenantId, campaignId, scriptType, toPhone, leadId, collectionsAccountId }) {
    const client = db();

    const { data: placeholder, error } = await client.from('dialer_call_log').insert({
        tenant_id: tenantId,
        campaign_id: campaignId,
        script_type: scriptType,
        phone: toPhone,
        lead_id: leadId || null,
        collections_account_id: collectionsAccountId || null,
        status: 'pending'
    }).select('id').single();

    if (error || !placeholder) {
        console.warn('[DialerQueue] No se pudo registrar el job de llamada:', error?.message);
        return { enqueued: false, reason: error?.message };
    }

    await dialerQueue.add('outbound-call', {
        callId: placeholder.id, tenantId, campaignId, scriptType, toPhone, leadId, collectionsAccountId
    });

    return { enqueued: true, callId: placeholder.id };
}

module.exports = { dialerQueue, enqueueCall, isWithinAllowedCallHours };

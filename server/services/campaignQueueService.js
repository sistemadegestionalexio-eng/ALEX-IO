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
    const optedOut = await optOutService.isOptedOut(tenantId, 'whatsapp', recipient.phone);
    if (optedOut) {
        console.log(`🚫 [CampaignQueue] Skipping opted-out recipient +${recipient.phone}`);
        await client.from('campaign_jobs').update({
            status: 'skipped',
            error_message: 'Opted-Out (STOP/SALIR)'
        }).eq('id', jobId);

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
        const delay = 35000 + Math.floor(Math.random() * 25000); // 35-60s anti-ban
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
                await client.from('campaign_jobs').update({
                    status: 'skipped',
                    error_message: 'Marcado como Template pero el tenant no tiene whatsapp_template_reengagement_name configurado en business_settings.'
                }).eq('id', jobId);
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
        await client.from('campaign_jobs').update({
            status: 'sent',
            sent_at: new Date().toISOString(),
            attempts: job.attemptsMade + 1,
            last_attempt_at: new Date().toISOString()
        }).eq('id', jobId);

        console.log(`✅ [CampaignQueue] Message sent successfully to +${recipient.phone}`);
    } catch (err) {
        console.error(`❌ [CampaignQueue] Failed to send message to +${recipient.phone}:`, err.message);
        
        // On last attempt, set status as failed
        if (job.attemptsMade >= job.opts.attempts - 1) {
            await client.from('campaign_jobs').update({
                status: 'failed',
                error_message: err.message.substring(0, 200),
                attempts: job.attemptsMade + 1,
                last_attempt_at: new Date().toISOString()
            }).eq('id', jobId);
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

        await client.from('campaigns').upsert({
            id: campaignId,
            tenant_id: tenantId,
            sent: sent,
            failed: failed,
            status: isFinished ? 'finished' : 'running'
        }, { onConflict: 'id' });

        console.log(`📊 [CampaignProgress] Campaign ${campaignId}: ${processed}/${total} processed (Sent: ${sent}, Failed: ${failed}, Skipped: ${skipped})`);
    } catch (e) {
        console.error(`❌ [CampaignProgress] Error updating progress for ${campaignId}:`, e.message);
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
    enqueueCampaignMessage
};

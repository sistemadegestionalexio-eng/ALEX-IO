/**
 * webhookBroker.js
 * Centralized broker for resolving instance_id from platform-specific signals.
 */

const { supabaseAdmin } = require('./supabaseClient');
const { logError } = require('../utils/logger');

/**
 * Resolves the instance_id based on a platform and a provider-specific identifier.
 * @param {string} platform - 'whatsapp', 'messenger', 'instagram', 'tiktok', etc.
 * @param {string} providerId - pageId, phoneId, sellerId, etc.
 * @returns {Promise<string|null>}
 */
async function resolveInstanceId(platform, providerId) {
    if (!supabaseAdmin) return null;
    if (!providerId) return null;

    const normalizedPlatform = String(platform || '').toLowerCase();
    const providerAliases = {
        facebook: ['facebook', 'messenger'],
        messenger: ['messenger', 'facebook'],
        instagram: ['instagram'],
        meta: ['meta', 'whatsapp', 'whatsapp_cloud']
    };
    const providers = providerAliases[normalizedPlatform] || [normalizedPlatform];

    try {
        // First try the new unified channel_instances table (Enterprise V5)
        const { data: channelData, error: channelError } = await supabaseAdmin
            .from('channel_instances')
            .select('instance_id')
            .eq('external_mapping_key', String(providerId))
            .eq('status', 'active')
            .limit(1)
            .maybeSingle();

        // 42703 = columna no existe -- la tabla channel_instances (Enterprise V5,
        // ver comentario arriba) todavía no tiene external_mapping_key en este
        // entorno; es un fallback esperado hacia whatsapp_sessions, no un error
        // real que valga la pena loguear en cada webhook del sistema.
        if (channelError && channelError.code !== 'PGRST116' && channelError.code !== '42P01' && channelError.code !== '42703') {
            logError(`[WebhookBroker] channel_instances DB Error for ${platform}:${providerId}`, channelError.message);
        }

        if (channelData) return channelData.instance_id;

        // Fallback to legacy whatsapp_sessions (Migration Phase)
        let query = supabaseAdmin
            .from('whatsapp_sessions')
            .select('instance_id')
            .eq('external_mapping_key', String(providerId))
            .in('status', ['online', 'active'])
            .order('updated_at', { ascending: false })
            .limit(1);

        if (providers.filter(Boolean).length > 0) {
            query = query.in('provider', providers);
        }

        const { data, error } = await query.maybeSingle();

        if (error && error.code !== 'PGRST116') {
            logError(`[WebhookBroker] DB Error for ${platform}:${providerId}`, error.message);
        }

        return data?.instance_id || null;
    } catch (err) {
        logError(`[WebhookBroker] Critical error resolving ${platform}:${providerId}`, err.message);
        return null;
    }
}

module.exports = { resolveInstanceId };

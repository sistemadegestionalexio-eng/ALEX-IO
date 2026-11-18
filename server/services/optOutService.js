/**
 * server/services/optOutService.js
 *
 * Service to manage customer opt-outs (unsubscriptions/STOP) for campaigns and automated flows.
 * Persists opt-out records to Supabase.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');

/**
 * Registers a new opt-out (unsubscription) for a user on a specific channel.
 *
 * @param {string} tenantId
 * @param {string} channel - e.g., 'whatsapp', 'telegram', 'email'
 * @param {string} userPhone - User phone number or identifier
 * @param {string} reason - Reason code (e.g. 'STOP', 'SALIR')
 */
async function registerOptOut(tenantId, channel, userPhone, reason = 'STOP') {
    const cleanPhone = String(userPhone).replace(/\D/g, '');
    if (!cleanPhone) return;

    try {
        const client = supabaseAdmin || supabase;
        const { error } = await client
            .from('opt_outs')
            .upsert({
                tenant_id: tenantId,
                channel: channel.toLowerCase(),
                user_phone: cleanPhone,
                reason,
                created_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,channel,user_phone' });

        if (error) throw error;
        console.log(`🚫 [OptOut] Registered opt-out for +${cleanPhone} on channel ${channel} (Reason: ${reason})`);
    } catch (e) {
        console.error(`❌ [OptOut] Failed to register opt-out for +${cleanPhone}:`, e.message);
    }
}

/**
 * Checks if a user has opted out from receiving messages on a specific channel for a tenant.
 *
 * @param {string} tenantId
 * @param {string} channel
 * @param {string} userPhone
 * @returns {Promise<boolean>}
 */
async function isOptedOut(tenantId, channel, userPhone, { failClosed = false } = {}) {
    const cleanPhone = String(userPhone).replace(/\D/g, '');
    if (!cleanPhone) return false;

    try {
        const client = supabaseAdmin || supabase;
        
        // 1. Check traditional opt_outs table
        const { data, error } = await client
            .from('opt_outs')
            .select('id')
            .eq('tenant_id', tenantId)
            .eq('channel', channel.toLowerCase())
            .eq('user_phone', cleanPhone)
            .maybeSingle();

        if (error) throw error;
        if (data) return true;

        // 2. Check campaign_optouts (NLP unsubscriptions)
        if (channel.toLowerCase() === 'whatsapp') {
            const { data: nlpData, error: nlpError } = await client
                .from('campaign_optouts')
                .select('id')
                .eq('tenant_id', tenantId)
                .eq('phone', cleanPhone)
                .maybeSingle();

            if (nlpError) throw nlpError;
            if (nlpData) return true;
        }

        return false;
    } catch (e) {
        console.error(`❌ [OptOut] Error checking opt-out for +${cleanPhone}:`, e.message);
        // 17 nov 2026 (CP1): el comentario decía "safe", pero mandar sin
        // poder verificar es lo contrario de seguro. En el envío de
        // campañas (failClosed: true) el job se reintenta en vez de salir
        // a ciegas.
        if (failClosed) throw e;
        return false; // Fallback to safe: assume not opted-out to prevent blocking messages if DB error
    }
}

async function registerNlpOptOut(tenantId, userPhone, phrase) {
    const cleanPhone = String(userPhone).replace(/\D/g, '');
    if (!cleanPhone) return;

    try {
        const client = supabaseAdmin || supabase;
        const { error } = await client
            .from('campaign_optouts')
            .upsert({
                tenant_id: tenantId,
                phone: cleanPhone,
                phrase: phrase.substring(0, 100),
                opted_out_at: new Date().toISOString()
            }, { onConflict: 'tenant_id,phone' });

        if (error) throw error;
        console.log(`🚫 [OptOut-NLP] Registered opt-out for +${cleanPhone} (Trigger phrase: "${phrase}")`);
    } catch (e) {
        console.error(`❌ [OptOut-NLP] Failed to register opt-out for +${cleanPhone}:`, e.message);
    }
}

module.exports = {
    registerOptOut,
    isOptedOut,
    registerNlpOptOut
};

/**
 * server/services/conversationStateService.js
 *
 * Centralized state service for bot pause/resume states (handoff human-to-bot).
 * Employs a fast in-memory cache for message receiving paths, backed by Supabase
 * for persistent storage across application restarts and scaling events.
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');

// Cache in-memory: key is `instanceId_remoteJid` -> true
const pausedLeads = new Map();

/**
 * Hydrates the in-memory cache from the database.
 * Typically called at server startup.
 */
async function hydrateCache() {
    try {
        const client = supabaseAdmin || supabase;
        const { data, error } = await client
            .from('conversation_states')
            .select('instance_id, remote_jid')
            .eq('is_bot_paused', true);

        if (error) throw error;

        pausedLeads.clear();
        if (data) {
            data.forEach(row => {
                const key = `${row.instance_id}_${row.remote_jid}`;
                pausedLeads.set(key, true);
            });
        }
        console.log(`✅ [ConversationState] Cache hydrated with ${pausedLeads.size} paused conversations.`);
    } catch (e) {
        console.error('❌ [ConversationState] Error hydrating cache:', e.message);
    }
}

/**
 * Checks if the bot is manually paused for a specific user chat (instanceId + remoteJid).
 * This runs with 0 database query overhead (uses local Map).
 *
 * @param {string} instanceId
 * @param {string} remoteJid
 * @returns {boolean}
 */
function isBotPaused(instanceId, remoteJid) {
    const key = `${instanceId}_${remoteJid}`;
    return pausedLeads.has(key);
}

/**
 * Pauses the bot for a specific conversation.
 *
 * @param {string} tenantId
 * @param {string} instanceId
 * @param {string} remoteJid
 * @param {string|null} agentId
 */
async function pauseBot(tenantId, instanceId, remoteJid, agentId = null) {
    const key = `${instanceId}_${remoteJid}`;
    pausedLeads.set(key, true);

    try {
        const client = supabaseAdmin || supabase;
        const { error } = await client
            .from('conversation_states')
            .upsert({
                tenant_id: tenantId,
                instance_id: instanceId,
                remote_jid: remoteJid,
                is_bot_paused: true,
                agent_id: agentId,
                paused_at: new Date().toISOString(),
                resumed_at: null
            }, { onConflict: 'tenant_id,instance_id,remote_jid' });

        if (error) throw error;
        console.log(`⏸️ [ConversationState] Bot paused for ${remoteJid} on ${instanceId}`);
    } catch (e) {
        console.error(`❌ [ConversationState] Failed to persist bot pause for ${remoteJid}:`, e.message);
    }
}

/**
 * Resumes the bot for a specific conversation.
 *
 * @param {string} tenantId
 * @param {string} instanceId
 * @param {string} remoteJid
 */
async function resumeBot(tenantId, instanceId, remoteJid) {
    const key = `${instanceId}_${remoteJid}`;
    pausedLeads.delete(key);

    try {
        const client = supabaseAdmin || supabase;
        const { error } = await client
            .from('conversation_states')
            .update({
                is_bot_paused: false,
                resumed_at: new Date().toISOString()
            })
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .eq('remote_jid', remoteJid);

        if (error) throw error;
        console.log(`▶️ [ConversationState] Bot resumed for ${remoteJid} on ${instanceId}`);
    } catch (e) {
        console.error(`❌ [ConversationState] Failed to persist bot resume for ${remoteJid}:`, e.message);
    }
}

module.exports = {
    hydrateCache,
    isBotPaused,
    pauseBot,
    resumeBot,
    _pausedLeadsMap: pausedLeads
};

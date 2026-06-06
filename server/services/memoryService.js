/**
 * memoryService.js — Servicio de Memoria Larga para ALEX IO v5
 *
 * Responsabilidades:
 * - Guardar hechos relevantes extraídos de conversaciones
 * - Recuperar memorias relevantes por similitud semántica
 * - Resumir memorias antiguas para reducir tokens
 */

const { supabase, supabaseAdmin } = require('./supabaseClient');
const db = supabaseAdmin || supabase;

const MEMORY_SIMILARITY_THRESHOLD = 0.72;
const MAX_MEMORIES_PER_QUERY      = 5;

// ── getRelevantMemories ───────────────────────────────────────────────────────

/**
 * Retrieves semantically relevant memories for a customer.
 * @param {string} tenantId
 * @param {string} customerId - phone number or JID
 * @param {Array}  queryEmbedding - vector from alexBrain.getEmbedding()
 * @returns {Array} array of memory objects { content, category, importance }
 */
async function getRelevantMemories(tenantId, customerId, queryEmbedding) {
    if (!db || !queryEmbedding) return [];

    try {
        const { data, error } = await db.rpc('match_customer_memories', {
            p_tenant_id:   tenantId,
            p_customer_id: customerId,
            p_embedding:   queryEmbedding,
            p_min_sim:     MEMORY_SIMILARITY_THRESHOLD,
            p_limit:       MAX_MEMORIES_PER_QUERY
        });

        if (error) {
            // Fallback: if RPC not available, do simple select
            console.warn('⚠️ [Memory] RPC match_customer_memories failed, using fallback:', error.message);
            return await getMemoriesFallback(tenantId, customerId);
        }

        return data || [];
    } catch (err) {
        console.error('❌ [Memory] getRelevantMemories error:', err.message);
        return [];
    }
}

// ── getMemoriesFallback ───────────────────────────────────────────────────────

/**
 * Fallback: returns most recent memories when RPC is unavailable.
 */
async function getMemoriesFallback(tenantId, customerId) {
    try {
        const { data } = await db
            .from('customer_memories')
            .select('content, category, importance, last_accessed')
            .eq('tenant_id', tenantId)
            .eq('customer_id', customerId)
            .order('importance', { ascending: false })
            .order('last_accessed', { ascending: false })
            .limit(MAX_MEMORIES_PER_QUERY);

        return data || [];
    } catch {
        return [];
    }
}

// ── saveMemory ────────────────────────────────────────────────────────────────

/**
 * Saves or updates a memory for a customer.
 * Uses upsert_customer_memory RPC to deduplicate by semantic similarity.
 */
async function saveMemory(tenantId, customerId, content, embedding, category = 'fact', importance = 3) {
    if (!db) return false;

    try {
        if (embedding) {
            // Use RPC for semantic deduplication
            await db.rpc('upsert_customer_memory', {
                p_tenant_id:   tenantId,
                p_customer_id: customerId,
                p_content:     content,
                p_embedding:   embedding,
                p_category:    category,
                p_importance:  importance
            });
        } else {
            // Fallback: simple insert without embedding
            await db.from('customer_memories').insert({
                tenant_id:   tenantId,
                customer_id: customerId,
                content,
                category,
                importance,
                created_at:  new Date().toISOString()
            });
        }
        return true;
    } catch (err) {
        console.error('❌ [Memory] saveMemory error:', err.message);
        return false;
    }
}

// ── getMemorySummary ──────────────────────────────────────────────────────────

/**
 * Returns a summary of memories for a customer.
 * Used by the /api/memories/summary/:id endpoint.
 */
async function getMemorySummary(tenantId, customerId) {
    if (!db) return { total_memories: 0, categories: {}, last_updated: null };

    try {
        const { data, error } = await db
            .from('customer_memories')
            .select('category, importance, created_at, last_accessed')
            .eq('tenant_id', tenantId)
            .eq('customer_id', customerId);

        if (error) throw error;

        const memories = data || [];
        const categories = {};
        let lastUpdated = null;

        for (const m of memories) {
            categories[m.category] = (categories[m.category] || 0) + 1;
            const ts = m.last_accessed || m.created_at;
            if (!lastUpdated || ts > lastUpdated) lastUpdated = ts;
        }

        return {
            total_memories: memories.length,
            categories,
            last_updated:   lastUpdated,
            avg_importance: memories.length
                ? (memories.reduce((s, m) => s + (m.importance || 3), 0) / memories.length).toFixed(1)
                : 0
        };
    } catch (err) {
        console.error('❌ [Memory] getMemorySummary error:', err.message);
        return { total_memories: 0, categories: {}, last_updated: null };
    }
}

// ── getAllMemories ────────────────────────────────────────────────────────────

/**
 * Returns all memories for a customer (for the dashboard).
 */
async function getAllMemories(tenantId, customerId) {
    if (!db) return [];

    try {
        const { data, error } = await db
            .from('customer_memories')
            .select('id, content, category, importance, created_at, last_accessed')
            .eq('tenant_id', tenantId)
            .eq('customer_id', customerId)
            .order('importance', { ascending: false })
            .order('last_accessed', { ascending: false });

        if (error) throw error;
        return data || [];
    } catch (err) {
        console.error('❌ [Memory] getAllMemories error:', err.message);
        return [];
    }
}

// ── deleteMemory ──────────────────────────────────────────────────────────────

async function deleteMemory(memoryId, tenantId) {
    if (!db) return false;

    const { error } = await db
        .from('customer_memories')
        .delete()
        .eq('id', memoryId)
        .eq('tenant_id', tenantId);

    return !error;
}

module.exports = { getRelevantMemories, saveMemory, getMemorySummary, getAllMemories, deleteMemory };

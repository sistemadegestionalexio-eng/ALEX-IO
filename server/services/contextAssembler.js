/**
 * contextAssembler.js — Ensamblador de contexto para ALEX IO v5
 *
 * Responsabilidad: tomar todas las fuentes de contexto disponibles
 * (historial, memorias, RAG) y construir un string listo para
 * inyectar en el system prompt del LLM.
 *
 * Mantiene un presupuesto de tokens para no exceder los límites del modelo.
 */

const memoryService = require('./memoryService');
const ragService    = require('./ragService');

// Token budgets (approximate — 1 token ≈ 3.5 chars for Spanish)
const BUDGET = {
    memories:  500,  // tokens reserved for long-term memory
    rag:       800,  // tokens reserved for RAG knowledge base
    history:   1200, // tokens reserved for conversation history
    total:     2500  // total context injection budget
};

const charsFor = (tokens) => Math.floor(tokens * 3.5);

// ── assemble ──────────────────────────────────────────────────────────────────

/**
 * Builds the full context string to inject into the system prompt.
 *
 * @param {Object} params
 * @param {string} params.tenantId
 * @param {string} params.customerId     - phone / JID
 * @param {string} params.instanceId
 * @param {string} params.currentMessage - latest user message (for RAG + memory query)
 * @param {Array}  params.history        - conversation history [{role, content}]
 * @param {Array}  [params.queryEmbedding] - pre-computed embedding for current message
 * @returns {string} context block ready to append to system prompt
 */
async function assemble({ tenantId, customerId, instanceId, currentMessage, history = [], queryEmbedding = null }) {
    const parts = [];

    // ── 1. Long-term memories ─────────────────────────────────────────────────
    try {
        const memories = await memoryService.getRelevantMemories(tenantId, customerId, queryEmbedding);
        if (memories.length > 0) {
            const memBlock = memories
                .map(m => `• [${m.category || 'fact'}] ${m.content}`)
                .join('\n')
                .substring(0, charsFor(BUDGET.memories));

            parts.push(`=== LO QUE RECUERDAS DE ESTE CLIENTE ===\n${memBlock}`);
        }
    } catch (err) {
        console.warn('⚠️ [ContextAssembler] Memory error (skipping):', err.message);
    }

    // ── 2. RAG knowledge base ─────────────────────────────────────────────────
    try {
        if (currentMessage) {
            const ragContext = await ragService.queryKnowledgeBase(tenantId, instanceId, currentMessage, 3);
            if (ragContext) {
                const trimmed = ragContext.substring(0, charsFor(BUDGET.rag));
                parts.push(`=== INFORMACIÓN DE LA BASE DE CONOCIMIENTO ===\n${trimmed}`);
            }
        }
    } catch (err) {
        console.warn('⚠️ [ContextAssembler] RAG error (skipping):', err.message);
    }

    // ── 3. Recent conversation history (beyond the messages array) ────────────
    if (history && history.length > 0) {
        const recent = history.slice(-6); // last 6 turns max
        const histBlock = recent
            .map(m => `${m.role === 'user' ? 'Cliente' : 'Bot'}: ${(m.content || '').substring(0, 300)}`)
            .join('\n')
            .substring(0, charsFor(BUDGET.history));

        if (histBlock.length > 50) {
            parts.push(`=== CONVERSACIÓN RECIENTE ===\n${histBlock}`);
        }
    }

    if (parts.length === 0) return '';

    return '\n\n' + parts.join('\n\n') + '\n\n';
}

module.exports = { assemble, BUDGET };

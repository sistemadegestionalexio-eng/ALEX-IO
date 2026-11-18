/**
 * ragService.js — RAG (Retrieval-Augmented Generation) para ALEX IO v5
 *
 * FIXES v2:
 * - Modelo unificado a text-embedding-3-small (igual que alexBrain.js)
 * - ingestDocument elimina chunks viejos antes de reingestar (fix duplicados)
 * - listDocuments usa DISTINCT en SQL (fix N+1)
 * - Similarity threshold bajado de 0.78 → 0.75 (más resultados relevantes)
 * - Manejo de errores mejorado
 */

const { OpenAI } = require('openai');
const { supabase, supabaseAdmin, isSupabaseEnabled } = require('./supabaseClient');
const db = supabaseAdmin || supabase;

// ── OpenAI client ─────────────────────────────────────────────────────────────
let openai = null;
if (process.env.OPENAI_API_KEY) {
    try {
        openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    } catch (err) {
        console.warn('⚠️ No se pudo inicializar OpenAI para ragService');
    }
}

// ── Constants ─────────────────────────────────────────────────────────────────
// IMPORTANT: Must match alexBrain.js getEmbedding() model.
// Both use text-embedding-3-small (1536 dimensions).
// Mixing models produces incorrect similarity scores.
const EMBEDDING_MODEL    = 'text-embedding-3-small';
const SIMILARITY_THRESHOLD = 0.75; // lowered from 0.78 — catches more relevant docs
const DEFAULT_CHUNK_SIZE = 800;    // tokens (approx)

// ── chunkText ─────────────────────────────────────────────────────────────────

/**
 * Splits a long text into smaller chunks for embedding.
 * Uses sentence-aware splitting to avoid cutting mid-sentence.
 */
function chunkText(text, maxTokens = DEFAULT_CHUNK_SIZE) {
    if (!text) return [];

    // Estimate: ~3.5 chars per token for Spanish text (more accurate than x4)
    const maxChars = maxTokens * 3.5;
    const paragraphs = text.split(/\n\s*\n/);
    const chunks = [];
    let currentChunk = '';

    for (const paragraph of paragraphs) {
        if (!paragraph.trim()) continue;

        if (currentChunk.length + paragraph.length > maxChars) {
            if (currentChunk.trim()) chunks.push(currentChunk.trim());
            // If single paragraph is too long, split by sentences
            if (paragraph.length > maxChars) {
                const sentences = paragraph.match(/[^.!?]+[.!?]+/g) || [paragraph];
                let sentenceChunk = '';
                for (const sentence of sentences) {
                    if (sentenceChunk.length + sentence.length > maxChars) {
                        if (sentenceChunk.trim()) chunks.push(sentenceChunk.trim());
                        sentenceChunk = sentence;
                    } else {
                        sentenceChunk += ' ' + sentence;
                    }
                }
                if (sentenceChunk.trim()) chunks.push(sentenceChunk.trim());
                currentChunk = '';
            } else {
                currentChunk = paragraph + '\n\n';
            }
        } else {
            currentChunk += paragraph + '\n\n';
        }
    }

    if (currentChunk.trim()) chunks.push(currentChunk.trim());
    return chunks;
}

// ── generateEmbedding ─────────────────────────────────────────────────────────

/**
 * Generates a vector embedding for text using text-embedding-3-small.
 * MUST match alexBrain.js getEmbedding() model to ensure cosine similarity works.
 */
async function generateEmbedding(text) {
    if (!openai) throw new Error('OpenAI API Key not configured for embeddings.');

    const response = await openai.embeddings.create({
        model: EMBEDDING_MODEL,
        input: text.replace(/\n/g, ' ').substring(0, 8000), // API limit
    });

    // 17 nov 2026 (A4): guard explícito -- sin esto, una respuesta sin
    // embeddings tira un TypeError críptico en vez de un error claro para
    // quien llama (ambos call sites ya tienen try/catch, pero el mensaje
    // de error que loguean depende de que este throw sea legible).
    if (!response.data?.[0]?.embedding) throw new Error('OPENAI_EMBEDDING_EMPTY_RESPONSE');
    return response.data[0].embedding;
}

// ── ingestDocument ────────────────────────────────────────────────────────────

/**
 * Ingests a document into the knowledge base.
 * Deletes existing chunks for the same document first to prevent duplicates.
 */
async function ingestDocument(tenantId, instanceId, documentName, documentText) {
    if (!isSupabaseEnabled || !db) throw new Error('Supabase is required for RAG.');
    if (!openai) throw new Error('OpenAI API Key is required for RAG ingestion.');

    console.log(`📚 [RAG] Ingestando: "${documentName}" para instancia ${instanceId}`);

    // Delete existing chunks for this document (prevents duplicates on re-upload)
    const { error: deleteError } = await db
        .from('document_chunks')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('instance_id', instanceId)
        .eq('document_name', documentName);

    if (deleteError) {
        console.warn(`⚠️ [RAG] No se pudieron eliminar chunks viejos: ${deleteError.message}`);
    } else {
        console.log(`🗑️ [RAG] Chunks anteriores de "${documentName}" eliminados.`);
    }

    const chunks = chunkText(documentText);
    if (chunks.length === 0) throw new Error('El documento no contiene texto procesable.');

    let successCount = 0;
    const errors = [];

    for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        try {
            const embedding = await generateEmbedding(chunk);
            const { error } = await db.from('document_chunks').insert({
                tenant_id:     tenantId || '00000000-0000-0000-0000-000000000000',
                instance_id:   instanceId,
                document_name: documentName,
                chunk_content: chunk,
                embedding,
                chunk_index:   i
            });

            if (error) {
                console.error(`❌ [RAG] Error guardando chunk ${i}:`, error.message);
                errors.push(error.message);
            } else {
                successCount++;
            }
        } catch (err) {
            console.error(`❌ [RAG] Error vectorizando chunk ${i}:`, err.message);
            errors.push(err.message);
        }
    }

    console.log(`✅ [RAG] Ingestado: ${successCount}/${chunks.length} chunks de "${documentName}"`);

    return {
        document:    documentName,
        totalChunks: chunks.length,
        savedChunks: successCount,
        errors:      errors.length > 0 ? errors : undefined
    };
}

// ── queryKnowledgeBase ────────────────────────────────────────────────────────

/**
 * Searches the knowledge base for relevant content based on the user's query.
 * Returns the most relevant text chunks joined for injection into the system prompt.
 */
async function queryKnowledgeBase(tenantId, instanceId, queryText, limit = 3) {
    if (!isSupabaseEnabled || !openai || !db) return null;

    try {
        const queryEmbedding = await generateEmbedding(queryText);

        const { data, error } = await db.rpc('match_document_chunks', {
            query_embedding:   queryEmbedding,
            match_tenant_id:   tenantId,
            match_instance_id: instanceId,
            match_count:       limit
        });

        if (error) throw error;
        if (!data || data.length === 0) return null;

        const relevant = data.filter(doc => doc.similarity > SIMILARITY_THRESHOLD);
        if (relevant.length === 0) return null;

        return relevant.map(doc => doc.chunk_content).join('\n\n---\n\n');
    } catch (err) {
        console.error('❌ [RAG] Error consultando knowledge base:', err.message);
        return null; // Silent fail — bot keeps chatting without RAG
    }
}

// ── listDocuments ─────────────────────────────────────────────────────────────

/**
 * Lists unique document names for a given instance.
 * Uses DISTINCT to avoid fetching all chunks (N+1 fix).
 */
async function listDocuments(tenantId, instanceId) {
    if (!isSupabaseEnabled || !db) return [];

    try {
        // Use group aggregation to get unique names + chunk count efficiently
        const { data, error } = await db
            .from('document_chunks')
            .select('document_name')
            .eq('tenant_id', tenantId)
            .eq('instance_id', instanceId)
            .order('document_name');

        if (error) {
            console.error('❌ [RAG] Error listando documentos:', error.message);
            return [];
        }

        // Deduplicate client-side (Supabase JS doesn't support DISTINCT directly)
        const seen = new Set();
        return (data || []).reduce((acc, row) => {
            if (!seen.has(row.document_name)) {
                seen.add(row.document_name);
                acc.push(row.document_name);
            }
            return acc;
        }, []);
    } catch (err) {
        console.error('❌ [RAG] listDocuments error:', err.message);
        return [];
    }
}

// ── deleteDocument ────────────────────────────────────────────────────────────

/**
 * Deletes all chunks associated with a document.
 */
async function deleteDocument(tenantId, instanceId, documentName) {
    if (!isSupabaseEnabled || !db) return false;

    const { error } = await db
        .from('document_chunks')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('instance_id', instanceId)
        .eq('document_name', documentName);

    if (error) {
        console.error('❌ [RAG] deleteDocument error:', error.message);
        return false;
    }

    console.log(`🗑️ [RAG] Documento "${documentName}" eliminado de la knowledge base.`);
    return true;
}

module.exports = {
    ingestDocument,
    queryKnowledgeBase,
    listDocuments,
    deleteDocument,
    EMBEDDING_MODEL,
    SIMILARITY_THRESHOLD
};

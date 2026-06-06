-- ============================================================
-- RAG + Memory Schema — ALEX IO v5
-- Ejecutar en Supabase Dashboard → SQL Editor
-- Requiere extensión pgvector habilitada.
-- ============================================================

-- Enable pgvector (run once per project)
CREATE EXTENSION IF NOT EXISTS vector;

-- Temporarily increase maintenance_work_mem to avoid ERROR 54000 when creating ivfflat indexes
SET maintenance_work_mem = '128MB';

-- ── document_chunks ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS document_chunks (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL,
    instance_id   TEXT NOT NULL,
    document_name TEXT NOT NULL,
    chunk_content TEXT NOT NULL,
    chunk_index   INTEGER DEFAULT 0,
    embedding     vector(1536),  -- text-embedding-3-small dimensions
    created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chunks_tenant_instance ON document_chunks(tenant_id, instance_id);
CREATE INDEX IF NOT EXISTS idx_chunks_document        ON document_chunks(tenant_id, instance_id, document_name);
-- Vector index for fast ANN search
CREATE INDEX IF NOT EXISTS idx_chunks_embedding ON document_chunks
    USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

ALTER TABLE document_chunks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Tenant isolation on document_chunks"
ON document_chunks FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

-- ── customer_memories ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS customer_memories (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL,
    customer_id   TEXT NOT NULL,
    bot_id        TEXT,
    content       TEXT NOT NULL,
    category      TEXT DEFAULT 'fact',
    importance    INTEGER DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
    embedding     vector(1536),
    access_count  INTEGER DEFAULT 0,
    last_accessed TIMESTAMPTZ DEFAULT NOW(),
    created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memories_tenant_customer ON customer_memories(tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_memories_importance      ON customer_memories(importance DESC);
CREATE INDEX IF NOT EXISTS idx_memories_embedding ON customer_memories
    USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

ALTER TABLE customer_memories ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Tenant isolation on customer_memories"
ON customer_memories FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

-- ── match_document_chunks ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION match_document_chunks(
    query_embedding   vector(1536),
    match_tenant_id   text,
    match_instance_id text,
    match_count       int DEFAULT 3
)
RETURNS TABLE (
    id            uuid,
    document_name text,
    chunk_content text,
    similarity    float
)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT
        dc.id,
        dc.document_name,
        dc.chunk_content,
        1 - (dc.embedding <=> query_embedding) AS similarity
    FROM document_chunks dc
    WHERE dc.tenant_id   = match_tenant_id
      AND dc.instance_id = match_instance_id
      AND dc.embedding IS NOT NULL
    ORDER BY dc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- ── match_customer_memories ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION match_customer_memories(
    p_tenant_id   text,
    p_customer_id text,
    p_embedding   vector(1536),
    p_min_sim     float DEFAULT 0.72,
    p_limit       int   DEFAULT 5
)
RETURNS TABLE (
    id          uuid,
    content     text,
    category    text,
    importance  integer,
    similarity  float
)
LANGUAGE plpgsql
AS $$
BEGIN
    -- Update last_accessed on retrieved memories
    UPDATE customer_memories
    SET last_accessed = NOW(),
        access_count  = access_count + 1
    WHERE tenant_id   = p_tenant_id
      AND customer_id = p_customer_id
      AND embedding IS NOT NULL
      AND 1 - (embedding <=> p_embedding) >= p_min_sim;

    RETURN QUERY
    SELECT
        cm.id,
        cm.content,
        cm.category,
        cm.importance,
        1 - (cm.embedding <=> p_embedding) AS similarity
    FROM customer_memories cm
    WHERE cm.tenant_id   = p_tenant_id
      AND cm.customer_id = p_customer_id
      AND cm.embedding IS NOT NULL
      AND 1 - (cm.embedding <=> p_embedding) >= p_min_sim
    ORDER BY cm.embedding <=> p_embedding
    LIMIT p_limit;
END;
$$;

-- ── upsert_customer_memory ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION upsert_customer_memory(
    p_tenant_id   text,
    p_customer_id text,
    p_content     text,
    p_embedding   vector(1536),
    p_category    text    DEFAULT 'fact',
    p_importance  integer DEFAULT 3
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    similar_id uuid;
    sim_threshold float := 0.92; -- very high — only merge if nearly identical
BEGIN
    -- Check for very similar existing memory (dedup)
    SELECT id INTO similar_id
    FROM customer_memories
    WHERE tenant_id   = p_tenant_id
      AND customer_id = p_customer_id
      AND embedding IS NOT NULL
      AND 1 - (embedding <=> p_embedding) >= sim_threshold
    LIMIT 1;

    IF similar_id IS NOT NULL THEN
        -- Update existing memory (keep higher importance)
        UPDATE customer_memories
        SET content       = p_content,
            importance    = GREATEST(importance, p_importance),
            embedding     = p_embedding,
            last_accessed = NOW(),
            access_count  = access_count + 1
        WHERE id = similar_id;
    ELSE
        -- Insert new memory
        INSERT INTO customer_memories
            (tenant_id, customer_id, content, embedding, category, importance)
        VALUES
            (p_tenant_id, p_customer_id, p_content, p_embedding, p_category, p_importance);
    END IF;
END;
$$;

-- ── touch_memories ────────────────────────────────────────────────────────────
-- Updates last_accessed for accessed memories (called by alexBrain)
CREATE OR REPLACE FUNCTION touch_memories(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE customer_memories
    SET last_accessed = NOW(),
        access_count  = access_count + 1
    WHERE id = ANY(p_ids);
END;
$$;

-- ====================================================================
-- FIX: Restringir acceso directo a RPCs críticas de telemetría y RAG
-- y resolver conflicto de sobrecarga de funciones para match_document_chunks
-- ====================================================================

-- 1. Restringir get_tenant_telemetry_last_days
REVOKE EXECUTE ON FUNCTION public.get_tenant_telemetry_last_days(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_tenant_telemetry_last_days(text, integer) TO service_role;

-- 2. Eliminar versiones obsoletas o duplicadas de match_document_chunks
DROP FUNCTION IF EXISTS public.match_document_chunks(public.vector, uuid, text, integer);
DROP FUNCTION IF EXISTS public.match_document_chunks(public.vector, text, text, integer);

-- Recrear la versión definitiva de match_document_chunks
CREATE OR REPLACE FUNCTION public.match_document_chunks(
    query_embedding public.vector,
    match_tenant_id text,
    match_instance_id text,
    match_count integer DEFAULT 5
)
RETURNS TABLE(
    id uuid,
    tenant_id text,
    instance_id text,
    document_name text,
    chunk_content text,
    similarity double precision
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT
        dc.id,
        dc.tenant_id,
        dc.instance_id,
        dc.document_name,
        dc.chunk_content,
        1 - (dc.embedding <=> query_embedding) AS similarity
    FROM document_chunks dc
    WHERE dc.tenant_id = match_tenant_id
      AND dc.instance_id = match_instance_id
    ORDER BY dc.embedding <=> query_embedding
    LIMIT match_count;
END;
$$;

-- Restringir la ejecución de match_document_chunks para que solo sea invocable por el backend
REVOKE EXECUTE ON FUNCTION public.match_document_chunks(public.vector, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_document_chunks(public.vector, text, text, integer) TO service_role;

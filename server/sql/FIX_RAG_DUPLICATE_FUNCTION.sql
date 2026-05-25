-- ====================================================================
-- FIX: Eliminar funciones RAG duplicadas y crear una sola definitiva
-- Error: "Could not choose the best candidate function between..."
-- ====================================================================

-- Paso 1: Eliminar AMBAS funciones duplicadas
DROP FUNCTION IF EXISTS public.match_document_chunks(public.vector, integer, text, text);
DROP FUNCTION IF EXISTS public.match_document_chunks(public.vector, text, text, integer);

-- Paso 2: Crear la versión ÚNICA y definitiva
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

-- Paso 3: Verificar que solo existe UNA función
SELECT routine_name, 
       string_agg(parameter_name || ' ' || data_type, ', ' ORDER BY ordinal_position) AS params
FROM information_schema.routines r
JOIN information_schema.parameters p ON r.specific_name = p.specific_name
WHERE r.routine_name = 'match_document_chunks'
  AND r.routine_schema = 'public'
  AND p.parameter_mode = 'IN'
GROUP BY routine_name;

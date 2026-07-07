-- ====================================================================
-- FIX: Crear get_client_memories con validación estricta de tenant_id
-- ====================================================================

CREATE OR REPLACE FUNCTION public.get_client_memories(
    p_tenant_id text,
    p_phone text
)
RETURNS TABLE (
    id uuid,
    tenant_id text,
    customer_id text,
    bot_id text,
    content text,
    category text,
    importance integer,
    embedding public.vector,
    access_count integer,
    last_accessed timestamptz,
    created_at timestamptz
) 
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    SELECT 
        cm.id,
        cm.tenant_id,
        cm.customer_id,
        cm.bot_id,
        cm.content,
        cm.category,
        cm.importance,
        cm.embedding,
        cm.access_count,
        cm.last_accessed,
        cm.created_at
    FROM public.customer_memories cm
    WHERE cm.tenant_id = p_tenant_id 
      AND (cm.customer_id = p_phone OR cm.customer_id = p_phone || '@s.whatsapp.net');
END;
$$;

-- Restringir ejecución para evitar invocación directa desde PostgREST
REVOKE EXECUTE ON FUNCTION public.get_client_memories(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_client_memories(text, text) TO service_role;

-- ============================================================
-- ALEX IO V5: FIX CRÍTICO -- get_conversations() filtraba mal por tenant
-- ============================================================
-- 8 agosto 2026: confirmado con una llamada real -- get_conversations()
-- llamado con p_tenant_id del tenant "ALEX IO Demo"
-- (e07fbe1b-be87-4a7f-a007-640b4fc04ce2) devolvía una conversación real
-- del tenant "Dueño WhatsApp" (3c7c45b2-...), del bot viejo "CAMA DE
-- PILATES" (17 de julio). Confirmado que NO es un problema del backend
-- Node (routes/saas.js:47 pasa `p_tenant_id: tenantId` correctamente,
-- con `tenantId` derivado del JWT autenticado, nunca de un parámetro del
-- cliente) -- el bug está DENTRO de la función SQL, que no filtraba por
-- tenant_id (o lo hacía mal) en su propia query. Esta función no estaba
-- versionada en el repo (se creó directo en el SQL Editor en algún
-- momento anterior) -- esta migración la reemplaza con una versión
-- correcta, agregando el filtro WHERE explícito.
--
-- De paso corrige un bug menor encontrado en el mismo hallazgo: la
-- columna `platform` casi nunca se escribe (el resto del código tagea
-- el canal dentro de `content` como "[instagram] texto", no en la
-- columna) -- la función ahora deriva el canal real desde ese prefijo si
-- la columna está vacía, en vez de mostrar "whatsapp" para todo.

CREATE OR REPLACE FUNCTION public.get_conversations(p_tenant_id text, p_limit integer DEFAULT 50)
RETURNS TABLE (
    remote_jid      text,
    last_message    text,
    last_message_at timestamptz,
    message_count   bigint,
    platform        text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        m.remote_jid,
        (array_agg(m.content ORDER BY m.created_at DESC))[1] AS last_message,
        max(m.created_at) AS last_message_at,
        count(*) AS message_count,
        COALESCE(
            NULLIF((array_agg(m.platform ORDER BY m.created_at DESC))[1], ''),
            substring((array_agg(m.content ORDER BY m.created_at DESC))[1] from '^\[([a-z_]+)\]'),
            'whatsapp'
        ) AS platform
    FROM public.messages m
    WHERE m.tenant_id = p_tenant_id
    GROUP BY m.remote_jid
    ORDER BY max(m.created_at) DESC
    LIMIT p_limit;
$$;

-- ✅ DONE. Verificar después de correr esto:
--   SELECT * FROM get_conversations('e07fbe1b-be87-4a7f-a007-640b4fc04ce2', 50);
-- NO debe aparecer ninguna fila con remote_jid = '68401733042238@lid'
-- (esa es del tenant Dueño, no de ALEX IO Demo).

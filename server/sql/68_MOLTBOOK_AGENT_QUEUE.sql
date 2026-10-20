-- ============================================================
-- 68_MOLTBOOK_AGENT_QUEUE.sql
--
-- Cola de aprobación del agente de ALEX IO en Moltbook. El heartbeat
-- autónomo (moltbookAgentService.js) SOLO redacta posts/comentarios acá
-- -- nunca los publica de verdad sin que el dueño apruebe cada uno desde
-- SuperAdmin -> Salud del Sistema. Publicar contenido público requiere
-- permiso explícito; esta tabla es la pieza que lo garantiza sin perder
-- la parte autónoma (buscar, decidir, redactar).
--
-- Mismo criterio que followup_approval_queue/prompt_refinement_queue
-- (ya existentes en el proyecto) -- cola con expiración, sin tabla de
-- auditoría aparte (moltbook_agent_activity ya cumple ese rol para lo
-- que sí se terminó publicando).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.moltbook_agent_queue (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    item_type TEXT NOT NULL CHECK (item_type IN ('post', 'comment', 'reply')),
    target_post_id TEXT,
    target_post_title TEXT,
    draft_title TEXT,
    draft_content TEXT NOT NULL,
    rationale TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'posted', 'failed', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ,
    resolved_by TEXT,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '72 hours'),
    error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_moltbook_queue_status
    ON public.moltbook_agent_queue (status, created_at);

CREATE INDEX IF NOT EXISTS idx_moltbook_queue_target_post
    ON public.moltbook_agent_queue (target_post_id)
    WHERE target_post_id IS NOT NULL;

ALTER TABLE public.moltbook_agent_queue ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito -- solo accesible vía supabaseAdmin (service_role).

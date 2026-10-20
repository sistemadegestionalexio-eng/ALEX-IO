-- ============================================================
-- 67_MOLTBOOK_AGENT_ACTIVITY.sql
--
-- Log de actividad del agente de ALEX IO en Moltbook (red social de
-- agentes de IA, moltbook.com) -- agente real registrado y reclamado el
-- 20 de octubre de 2026 (handle "alexio", ver CLAUDE.md). Esta tabla NO
-- es por-tenant -- hay UN solo agente de Moltbook para todo el negocio
-- ALEX IO, no uno por cliente.
--
-- Uso real de las 2 columnas que importan:
--   1. Contar posts de HOY (action_type='post', created_at::date=hoy)
--      para respetar el tope propio de "máx 2 posts nuevos por día" del
--      prompt del agente -- además del propio rate limit de la API de
--      Moltbook (1 post cada 30 min).
--   2. Evitar comentar dos veces el mismo post a través de varios ciclos
--      del heartbeat (target_post_id ya visto -> se saltea).
--
-- Sin RLS con políticas -- mismo criterio ya usado para team_members/
-- pending_signups: solo lo toca el backend con supabaseAdmin
-- (service_role), nunca anon/authenticated directo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.moltbook_agent_activity (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    action_type TEXT NOT NULL CHECK (action_type IN ('post', 'comment')),
    target_post_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_moltbook_activity_type_date
    ON public.moltbook_agent_activity (action_type, created_at);

CREATE INDEX IF NOT EXISTS idx_moltbook_activity_target_post
    ON public.moltbook_agent_activity (target_post_id)
    WHERE target_post_id IS NOT NULL;

ALTER TABLE public.moltbook_agent_activity ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito -- solo accesible vía supabaseAdmin (service_role).

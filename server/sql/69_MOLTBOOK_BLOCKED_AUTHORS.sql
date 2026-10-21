-- ============================================================
-- 69_MOLTBOOK_BLOCKED_AUTHORS.sql
--
-- 21 octubre 2026: a pedido del dueño, revisando los hilos reales
-- (sección "Ver hilos" en Salud del Sistema) -- varios autores detectados
-- como ruido real (ataques de prompt injection confirmados como
-- anon77983, spam promocional de cripto/referidos, comentarios de
-- "testing API access" sin contenido real). Esta tabla guarda una
-- lista propia de autores bloqueados -- nunca modera nada en Moltbook
-- mismo (no tenemos permisos de admin de esa plataforma), solo:
--   1. Filtra sus comentarios de la vista "Ver hilos" en SuperAdmin.
--   2. Evita que discoverAndEngage() considere posts escritos por ellos.
--
-- Mismo patrón que moltbook_agent_queue -- RLS encendido, sin políticas
-- a propósito, solo accesible vía supabaseAdmin (service_role bypassa
-- RLS, no hace falta ninguna política permisiva -- ver CLAUDE.md
-- sección 148 sobre por qué nunca hay que agregar una política "Service
-- Role full access" sin TO service_role explícito).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.moltbook_blocked_authors (
    author_name TEXT PRIMARY KEY,
    reason TEXT,
    blocked_by TEXT,
    blocked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.moltbook_blocked_authors ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito -- solo accesible vía supabaseAdmin (service_role).

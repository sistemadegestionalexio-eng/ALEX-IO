-- ============================================================
-- 37_TEAM_MEMBERS.sql
-- Multi-usuario por tenant: un dueño puede invitar a otras personas a
-- operar el mismo negocio (Live Chat, CRM, Config, etc.) sin compartir su
-- contraseña. Un solo rol ("Miembro"), sin niveles Admin/Agente -- ver
-- CLAUDE.md para el diseño completo. `status` distingue invitación
-- pendiente de aceptada/revocada; `user_id` queda NULL hasta que la
-- persona invitada crea su propia cuenta de Supabase Auth y acepta.
--
-- RLS habilitado, SIN políticas para anon/authenticated -- solo el
-- backend (service_role, que bypassa RLS) toca esta tabla, mismo
-- criterio que pending_signups (26_CREATE_PENDING_SIGNUPS_AND_USER_FIELDS.sql).
--
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.team_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.users(id),
    user_id UUID REFERENCES auth.users(id),
    email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
    invited_by UUID REFERENCES public.users(id),
    invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    accepted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, email)
);

CREATE INDEX IF NOT EXISTS idx_team_members_user_id ON public.team_members (user_id);
CREATE INDEX IF NOT EXISTS idx_team_members_tenant_id ON public.team_members (tenant_id);

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;

-- ✅ DONE.

-- ============================================================
-- 🔥 ALEX IO V5: FIX MISSING LEADS TABLE
-- ============================================================

CREATE TABLE IF NOT EXISTS public.leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    instance_id TEXT NOT NULL,
    remote_jid TEXT NOT NULL,
    is_lead BOOLEAN DEFAULT false,
    name TEXT,
    email TEXT,
    temperature TEXT,
    score INTEGER,
    summary TEXT,
    tags TEXT[] DEFAULT '{}',
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (instance_id, remote_jid)
);

-- Enable RLS
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

-- Allow full access to backend Service Role
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'leads') THEN
        -- 21 oct 2026: `TO service_role` agregado -- sin esto, Postgres
        -- aplica la política a PUBLIC (cualquier rol, incluido `anon`),
        -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql para el detalle
        -- completo del hallazgo (confirmado explotable para esta misma
        -- tabla en CLAUDE.md sección 49).
        CREATE POLICY "Service Role full access" ON public.leads FOR ALL TO service_role USING (true);
    END IF;
END $$;

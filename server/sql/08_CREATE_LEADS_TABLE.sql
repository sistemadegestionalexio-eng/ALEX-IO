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
        CREATE POLICY "Service Role full access" ON public.leads FOR ALL USING (true);
    END IF;
END $$;

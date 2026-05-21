-- ============================================================
-- 🔥 ALEX IO V5: FIX LEADS TABLE SCHEMA
-- Run this in Supabase SQL Editor
-- ============================================================

-- 1. Add missing columns that the backend expects
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'ACTIVE';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS stage TEXT DEFAULT 'new';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS last_message TEXT;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ;

-- 2. Backfill phone from remote_jid for existing rows
UPDATE public.leads 
SET phone = SPLIT_PART(remote_jid, '@', 1) 
WHERE phone IS NULL AND remote_jid IS NOT NULL;

-- 3. Backfill created_at from updated_at for existing rows
UPDATE public.leads 
SET created_at = updated_at 
WHERE created_at IS NULL AND updated_at IS NOT NULL;

-- 4. Add unique constraint for tenant_id + phone (for bulk upsert)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_tenant_phone_key') THEN
        -- Only create if phone column has data and would not conflict
        BEGIN
            ALTER TABLE public.leads ADD CONSTRAINT leads_tenant_phone_key UNIQUE (tenant_id, phone);
        EXCEPTION WHEN OTHERS THEN
            RAISE NOTICE 'Constraint leads_tenant_phone_key skipped: %', SQLERRM;
        END;
    END IF;
END $$;

-- 5. Create indexes for common queries
CREATE INDEX IF NOT EXISTS idx_leads_tenant_id ON public.leads (tenant_id);
CREATE INDEX IF NOT EXISTS idx_leads_temperature ON public.leads (temperature);
CREATE INDEX IF NOT EXISTS idx_leads_created_at ON public.leads (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_stage ON public.leads (stage);

-- ✅ DONE. Refresh your Supabase dashboard to see the updated schema.

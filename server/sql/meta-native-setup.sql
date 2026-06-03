-- ================================================================
-- META NATIVE INTEGRATION — Schema Setup
-- Run this in Supabase SQL Editor before enabling native Meta OAuth.
-- ================================================================

ALTER TABLE public.whatsapp_sessions
  ADD COLUMN IF NOT EXISTS tenant_id TEXT,
  ADD COLUMN IF NOT EXISTS owner_email TEXT,
  ADD COLUMN IF NOT EXISTS company_name TEXT,
  ADD COLUMN IF NOT EXISTS provider TEXT,
  ADD COLUMN IF NOT EXISTS external_mapping_key TEXT,
  ADD COLUMN IF NOT EXISTS meta_access_token TEXT,
  ADD COLUMN IF NOT EXISTS meta_business_account_id TEXT,
  ADD COLUMN IF NOT EXISTS credentials_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS custom_prompt TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'disconnected',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_meta_lookup
  ON public.whatsapp_sessions(provider, external_mapping_key, status, updated_at DESC)
  WHERE provider IN ('messenger', 'instagram', 'facebook');

CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_meta_tenant
  ON public.whatsapp_sessions(tenant_id, provider, status, updated_at DESC)
  WHERE provider IN ('messenger', 'instagram', 'facebook');

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_sessions_meta_provider_key
  ON public.whatsapp_sessions(provider, external_mapping_key)
  WHERE provider IN ('messenger', 'instagram', 'facebook') AND external_mapping_key IS NOT NULL;

-- ================================================================
-- MANYCHAT BRIDGE — Schema Setup
-- Run this in Supabase SQL Editor (Production)
-- ================================================================

-- Token de acceso único por tenant para autenticar requests de ManyChat
ALTER TABLE public.users 
  ADD COLUMN IF NOT EXISTS manychat_api_token TEXT;

-- Índice para lookup rápido por token (se consulta en cada mensaje)
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_manychat_token 
  ON public.users(manychat_api_token) 
  WHERE manychat_api_token IS NOT NULL;


-- Sesión OAuth de ManyChat en el almacén unificado de canales
ALTER TABLE public.whatsapp_sessions
  ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS provider TEXT,
  ADD COLUMN IF NOT EXISTS owner_email TEXT,
  ADD COLUMN IF NOT EXISTS company_name TEXT,
  ADD COLUMN IF NOT EXISTS external_mapping_key TEXT,
  ADD COLUMN IF NOT EXISTS meta_access_token TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_manychat_tenant
  ON public.whatsapp_sessions(tenant_id, provider, status, updated_at DESC)
  WHERE provider = 'manychat';

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_sessions_manychat_page
  ON public.whatsapp_sessions(tenant_id, external_mapping_key)
  WHERE provider = 'manychat' AND external_mapping_key IS NOT NULL;

-- Historial de conversación por subscriber_id de ManyChat
CREATE TABLE IF NOT EXISTS public.manychat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  subscriber_id TEXT NOT NULL,
  channel TEXT DEFAULT 'instagram'
    CHECK (channel IN ('instagram', 'facebook', 'whatsapp', 'telegram')),
  first_name TEXT,
  last_name TEXT,
  message_count INTEGER DEFAULT 0,
  last_message_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(tenant_id, subscriber_id)
);

-- Índice para lookup rápido
CREATE INDEX IF NOT EXISTS idx_manychat_conv_lookup 
  ON public.manychat_conversations(tenant_id, subscriber_id);

-- Función para generar token seguro
CREATE OR REPLACE FUNCTION generate_manychat_token()
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN 'ALEX_' || UPPER(REPLACE(gen_random_uuid()::TEXT, '-', ''));
END;
$$;

-- RLS básico
ALTER TABLE public.manychat_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Tenants can view own manychat conversations" ON public.manychat_conversations;
CREATE POLICY "Tenants can view own manychat conversations" 
  ON public.manychat_conversations 
  FOR SELECT 
  USING (tenant_id = auth.uid());

DROP POLICY IF EXISTS "Service role full access manychat" ON public.manychat_conversations;
CREATE POLICY "Service role full access manychat" 
  ON public.manychat_conversations 
  FOR ALL 
  USING (true) 
  WITH CHECK (true);

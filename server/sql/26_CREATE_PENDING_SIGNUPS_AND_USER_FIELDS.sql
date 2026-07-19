-- ============================================================
-- 26_CREATE_PENDING_SIGNUPS_AND_USER_FIELDS.sql
-- Registro verificado por WhatsApp (18 julio 2026): antes de crear la
-- cuenta real (Supabase Auth), el usuario llena nombre completo,
-- dirección, WhatsApp y descripción de su negocio, y valida el WhatsApp
-- con un código de 6 dígitos. Esta tabla guarda esos datos MIENTRAS se
-- verifica -- nunca se crea una cuenta de Supabase Auth a medio
-- confirmar. Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.pending_signups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name TEXT NOT NULL,
    address TEXT NOT NULL,
    whatsapp_number TEXT NOT NULL,
    business_description TEXT NOT NULL,
    otp_code_hash TEXT NOT NULL,
    otp_expires_at TIMESTAMPTZ NOT NULL,
    otp_attempts INTEGER NOT NULL DEFAULT 0,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pending_signups_whatsapp_number ON public.pending_signups (whatsapp_number);
CREATE INDEX IF NOT EXISTS idx_pending_signups_created_at ON public.pending_signups (created_at);

-- RLS habilitado, sin políticas para anon/authenticated -- solo el
-- backend (service_role, que bypassa RLS) toca esta tabla. Nunca se
-- expone directo vía PostgREST con una key pública.
ALTER TABLE public.pending_signups ENABLE ROW LEVEL SECURITY;

-- Campos que el registro verificado agrega a `users` -- `full_name` y
-- `phone` ya existían (schema base), estos 2 son nuevos.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS business_description TEXT;

-- ✅ DONE.

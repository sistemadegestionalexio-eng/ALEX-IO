-- TAREA 1 — Modelo de datos (SQL) para White Label

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS is_white_label BOOLEAN DEFAULT false;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_brand_name TEXT;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_logo_url TEXT;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_primary_color TEXT DEFAULT '#3B82F6';

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_secondary_color TEXT DEFAULT '#1E293B';

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS custom_domain TEXT;
    -- preparado para Opción 3 a futuro, no se usa todavía

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_support_email TEXT;

-- Vincula un tenant (cliente final) a la agencia white label que lo gestiona
-- Distinto de "referrals" que es solo para tracking de comisión de afiliado
ALTER TABLE public.users 
    ADD COLUMN IF NOT EXISTS managed_by_partner_id UUID REFERENCES public.partners(id);

CREATE INDEX IF NOT EXISTS idx_users_managed_by_partner 
    ON public.users(managed_by_partner_id);

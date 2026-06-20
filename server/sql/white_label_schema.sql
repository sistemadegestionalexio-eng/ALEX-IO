-- Extender partners para white label (NO tocar campos de afiliados)
ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS is_white_label BOOLEAN DEFAULT false;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS reseller_package TEXT 
    CHECK (reseller_package IN ('package_10', 'package_30', 'package_50', NULL));

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS reseller_package_limit INTEGER DEFAULT 0;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS reseller_package_active_count INTEGER DEFAULT 0;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS reseller_package_expires_at TIMESTAMPTZ;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_brand_name TEXT;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_logo_url TEXT;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS white_label_brand_color TEXT DEFAULT '#3B82F6';

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS custom_domain TEXT;

ALTER TABLE public.partners 
    ADD COLUMN IF NOT EXISTS referral_slug TEXT UNIQUE;

-- Vincula un tenant (cliente final) a la agencia que lo gestiona
ALTER TABLE public.users 
    ADD COLUMN IF NOT EXISTS managed_by_partner_id UUID REFERENCES public.partners(id);

CREATE INDEX IF NOT EXISTS idx_users_managed_by_partner 
    ON public.users(managed_by_partner_id);
CREATE INDEX IF NOT EXISTS idx_partners_referral_slug 
    ON public.partners(referral_slug);

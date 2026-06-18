-- ============================================================
-- ALEX IO — White Label Agency Migration
-- Adds branding and custom domain columns to partners table
-- ============================================================

-- 1. Add new branding columns to partners table
ALTER TABLE public.partners 
ADD COLUMN IF NOT EXISTS custom_domain VARCHAR(255),
ADD COLUMN IF NOT EXISTS logo_url VARCHAR(1024),
ADD COLUMN IF NOT EXISTS brand_color VARCHAR(20) DEFAULT '#06b6d4';

-- 2. Create index for fast domain/slug lookups (important for Login page dynamic branding)
CREATE INDEX IF NOT EXISTS idx_partners_custom_domain ON public.partners(custom_domain);
CREATE INDEX IF NOT EXISTS idx_partners_referral_slug ON public.partners(referral_slug);

-- 3. Update existing partners to have a default brand color if they don't have one
UPDATE public.partners SET brand_color = '#06b6d4' WHERE brand_color IS NULL;

-- Note: The agency dashboard will use referral_slug as a fallback if custom_domain is not configured.
-- Example: app.alex.io/?agency=miagencia (where 'miagencia' is the referral_slug)

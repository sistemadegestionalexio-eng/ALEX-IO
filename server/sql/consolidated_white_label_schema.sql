-- ============================================================
-- ALEX IO — Consolidated White Label and Partner Schema Migration
-- Runs idempotently on Supabase.
-- ============================================================

-- 1. Ensure all columns exist in public.partners
DO $$
BEGIN
  -- Boolean flag for white label capability
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='is_white_label') THEN
    ALTER TABLE public.partners ADD COLUMN is_white_label BOOLEAN DEFAULT false;
  END IF;

  -- Brand / Company Name
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='white_label_brand_name') THEN
    ALTER TABLE public.partners ADD COLUMN white_label_brand_name TEXT;
  END IF;

  -- Logo URLs (both new and legacy versions)
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='white_label_logo_url') THEN
    ALTER TABLE public.partners ADD COLUMN white_label_logo_url TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='logo_url') THEN
    ALTER TABLE public.partners ADD COLUMN logo_url TEXT;
  END IF;

  -- Colors (new, primary/secondary and legacy versions)
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='white_label_brand_color') THEN
    ALTER TABLE public.partners ADD COLUMN white_label_brand_color TEXT DEFAULT '#3B82F6';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='white_label_primary_color') THEN
    ALTER TABLE public.partners ADD COLUMN white_label_primary_color TEXT DEFAULT '#3B82F6';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='white_label_secondary_color') THEN
    ALTER TABLE public.partners ADD COLUMN white_label_secondary_color TEXT DEFAULT '#1E293B';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='brand_color') THEN
    ALTER TABLE public.partners ADD COLUMN brand_color TEXT DEFAULT '#3B82F6';
  END IF;

  -- Support Email & Custom Domain
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='white_label_support_email') THEN
    ALTER TABLE public.partners ADD COLUMN white_label_support_email TEXT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='custom_domain') THEN
    ALTER TABLE public.partners ADD COLUMN custom_domain TEXT;
  END IF;

  -- Reseller package tracking
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='reseller_package') THEN
    ALTER TABLE public.partners ADD COLUMN reseller_package TEXT CHECK (reseller_package IN ('package_10', 'package_30', 'package_50', NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='reseller_package_limit') THEN
    ALTER TABLE public.partners ADD COLUMN reseller_package_limit INTEGER DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='reseller_package_active_count') THEN
    ALTER TABLE public.partners ADD COLUMN reseller_package_active_count INTEGER DEFAULT 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='partners' AND column_name='reseller_package_expires_at') THEN
    ALTER TABLE public.partners ADD COLUMN reseller_package_expires_at TIMESTAMPTZ;
  END IF;

END $$;

-- 2. Make sure public.users has managed_by_partner_id correctly referenced
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='managed_by_partner_id') THEN
    ALTER TABLE public.users ADD COLUMN managed_by_partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 3. Create indexes for fast lookup (critical for login & custom domain routing resolution)
CREATE INDEX IF NOT EXISTS idx_partners_custom_domain ON public.partners(custom_domain);
CREATE INDEX IF NOT EXISTS idx_partners_referral_slug ON public.partners(referral_slug);
CREATE INDEX IF NOT EXISTS idx_users_managed_by_partner ON public.users(managed_by_partner_id);

-- 4. Sync initial data (migrate any legacy branding values to new ones if they exist)
UPDATE public.partners 
SET 
  white_label_logo_url = COALESCE(white_label_logo_url, logo_url),
  white_label_brand_color = COALESCE(white_label_brand_color, brand_color, '#3B82F6'),
  white_label_primary_color = COALESCE(white_label_primary_color, brand_color, '#3B82F6')
WHERE 
  white_label_logo_url IS NULL OR 
  white_label_brand_color IS NULL OR 
  white_label_primary_color IS NULL;

-- 5. Secure database trigger handle_new_user()
-- Resolves and assigns managed_by_partner_id safely on the server side
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
    v_partner_id UUID;
    v_ref_code VARCHAR(30);
    v_ref_slug TEXT;
    v_agency_id UUID;
BEGIN
    -- Resolve agency_id from referral_slug (highly secure)
    v_ref_slug := NEW.raw_user_meta_data->>'referral_slug';
    IF v_ref_slug IS NOT NULL THEN
        SELECT id INTO v_agency_id FROM public.partners WHERE referral_slug = v_ref_slug AND is_white_label = true;
    END IF;

    -- Fallback to client-side metadata value if not resolved above (legacy fallback)
    IF v_agency_id IS NULL THEN
        BEGIN
            v_agency_id := CAST(NEW.raw_user_meta_data->>'agency_id' AS UUID);
        EXCEPTION WHEN OTHERS THEN
            v_agency_id := NULL;
        END;
    END IF;

    INSERT INTO public.users (
        id, 
        email, 
        full_name, 
        company_name, 
        plan, 
        subscription_status, 
        monthly_message_limit, 
        monthly_messages_used, 
        created_at,
        managed_by_partner_id
    )
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
        COALESCE(NEW.raw_user_meta_data->>'company_name', ''),
        COALESCE(NEW.raw_user_meta_data->>'plan', 'free'),
        'active',
        1000,
        0,
        NOW(),
        v_agency_id
    )
    ON CONFLICT (id) DO NOTHING;

    -- Increment reseller active count atomically if user was linked
    IF v_agency_id IS NOT NULL THEN
        UPDATE public.partners
        SET reseller_package_active_count = COALESCE(reseller_package_active_count, 0) + 1
        WHERE id = v_agency_id;
    END IF;

    -- Referral tracking logic (Affiliates)
    v_ref_code := NEW.raw_user_meta_data->>'referral_code';
    IF v_ref_code IS NOT NULL THEN
        SELECT id INTO v_partner_id FROM public.partners WHERE referral_code = v_ref_code AND status = 'active';
        
        IF v_partner_id IS NOT NULL THEN
            BEGIN
                INSERT INTO public.referrals (partner_id, tenant_id, referred_user_id, referral_code)
                VALUES (v_partner_id, NEW.id, NEW.id, v_ref_code)
                ON CONFLICT DO NOTHING;
            EXCEPTION WHEN OTHERS THEN
                NULL; -- Silent fail
            END;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Recreate trigger
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- ROLLBACK SECTION (Uncomment to revert if needed)
-- ============================================================
-- ALTER TABLE public.users DROP COLUMN IF EXISTS managed_by_partner_id;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS is_white_label;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS white_label_brand_name;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS white_label_logo_url;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS white_label_brand_color;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS white_label_primary_color;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS white_label_secondary_color;
-- ALTER TABLE public.partners DROP COLUMN IF EXISTS white_label_support_email;
-- DROP INDEX IF EXISTS idx_partners_custom_domain;
-- DROP INDEX IF EXISTS idx_partners_referral_slug;
-- DROP INDEX IF EXISTS idx_users_managed_by_partner;

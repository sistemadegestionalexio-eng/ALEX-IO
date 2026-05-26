-- ============================================================
-- ALEX IO — Partner / Agency Program — Database Schema
-- Run this in Supabase SQL Editor
-- ============================================================

-- 1. ENUMS
DO $$ BEGIN
  CREATE TYPE partner_type   AS ENUM ('affiliate','agency','reseller');
  CREATE TYPE partner_status AS ENUM ('pending_approval','active','suspended');
  CREATE TYPE commission_status AS ENUM ('pending_clearance','approved','rejected','refunded');
  CREATE TYPE payout_status  AS ENUM ('pending','processing','paid','failed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. PARTNERS
CREATE TABLE IF NOT EXISTS public.partners (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    type             partner_type       NOT NULL DEFAULT 'affiliate',
    referral_code    VARCHAR(30)  UNIQUE NOT NULL,
    referral_slug    VARCHAR(50)  UNIQUE NOT NULL,
    commission_rate  NUMERIC(5,2) NOT NULL DEFAULT 20.00,
    payout_method    VARCHAR(50)  NOT NULL DEFAULT 'paypal',
    payout_email     VARCHAR(255) NOT NULL,
    company_name     VARCHAR(150),
    tax_id           VARCHAR(50),
    status           partner_status NOT NULL DEFAULT 'pending_approval',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. REFERRAL CLICKS (attribution tracking)
CREATE TABLE IF NOT EXISTS public.referral_clicks (
    id             BIGSERIAL PRIMARY KEY,
    partner_id     UUID NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
    referral_code  VARCHAR(30) NOT NULL,
    ip_address     INET,
    user_agent     TEXT,
    country        VARCHAR(3),
    device_type    VARCHAR(20),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. REFERRALS (attribution record)
CREATE TABLE IF NOT EXISTS public.referrals (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id          UUID NOT NULL REFERENCES public.partners(id) ON DELETE RESTRICT,
    tenant_id           UUID NOT NULL,
    referred_user_id    UUID NOT NULL,
    attribution_source  VARCHAR(50) NOT NULL DEFAULT 'cookie',
    referral_code       VARCHAR(30) NOT NULL,
    conversion_status   VARCHAR(20) NOT NULL DEFAULT 'lead',
    converted_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. PAYOUTS (must be created BEFORE commissions — FK dependency)
CREATE TABLE IF NOT EXISTS public.payouts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id       UUID NOT NULL REFERENCES public.partners(id) ON DELETE RESTRICT,
    amount           NUMERIC(10,2) NOT NULL,
    currency         VARCHAR(3)   NOT NULL DEFAULT 'USD',
    payout_provider  VARCHAR(50)  NOT NULL,
    payout_reference VARCHAR(255),
    status           payout_status NOT NULL DEFAULT 'pending',
    notes            TEXT,
    paid_at          TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. COMMISSIONS (financial ledger — references payouts)
CREATE TABLE IF NOT EXISTS public.commissions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id        UUID NOT NULL REFERENCES public.partners(id) ON DELETE RESTRICT,
    tenant_id         UUID NOT NULL,
    subscription_id   VARCHAR(100),
    invoice_id        VARCHAR(100),
    billing_provider  VARCHAR(30) NOT NULL DEFAULT 'stripe',
    amount            NUMERIC(10,2) NOT NULL,
    currency          VARCHAR(3)   NOT NULL DEFAULT 'USD',
    commission_rate   NUMERIC(5,2) NOT NULL,
    commission_amount NUMERIC(10,2) NOT NULL,
    status            commission_status NOT NULL DEFAULT 'pending_clearance',
    payout_id         UUID,  -- FK added below via ALTER TABLE
    billing_period    VARCHAR(7) NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Add FK after both tables exist (avoids forward-reference error)
-- Wrapped in DO block so it's safe to re-run (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'fk_commissions_payout'
    AND table_name = 'commissions'
  ) THEN
    ALTER TABLE public.commissions
      ADD CONSTRAINT fk_commissions_payout
      FOREIGN KEY (payout_id) REFERENCES public.payouts(id)
      ON DELETE SET NULL
      DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;


-- 7. AUDIT LOGS
CREATE TABLE IF NOT EXISTS public.partner_audit_logs (
    id          BIGSERIAL PRIMARY KEY,
    partner_id  UUID REFERENCES public.partners(id) ON DELETE SET NULL,
    action      VARCHAR(100) NOT NULL,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. PERFORMANCE INDEXES
CREATE INDEX IF NOT EXISTS idx_partners_user      ON public.partners(user_id);
CREATE INDEX IF NOT EXISTS idx_partners_code      ON public.partners(referral_code);
CREATE INDEX IF NOT EXISTS idx_referrals_partner  ON public.referrals(partner_id);
CREATE INDEX IF NOT EXISTS idx_referrals_tenant   ON public.referrals(tenant_id);
CREATE INDEX IF NOT EXISTS idx_clicks_partner     ON public.referral_clicks(partner_id, referral_code);
CREATE INDEX IF NOT EXISTS idx_clicks_created     ON public.referral_clicks(created_at);
CREATE INDEX IF NOT EXISTS idx_commissions_partner ON public.commissions(partner_id);
CREATE INDEX IF NOT EXISTS idx_commissions_status  ON public.commissions(status);
CREATE INDEX IF NOT EXISTS idx_commissions_period  ON public.commissions(billing_period);
CREATE INDEX IF NOT EXISTS idx_payouts_partner     ON public.payouts(partner_id);
CREATE INDEX IF NOT EXISTS idx_payouts_status      ON public.payouts(status);

-- 9. UPDATED_AT TRIGGER
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_partners_updated ON public.partners;
CREATE TRIGGER trg_partners_updated
  BEFORE UPDATE ON public.partners
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- 10. ROW LEVEL SECURITY
ALTER TABLE public.partners           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commissions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payouts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_clicks    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_audit_logs ENABLE ROW LEVEL SECURITY;

-- Drop existing policies first (idempotent re-run safety)
DROP POLICY IF EXISTS "partner_own_read"           ON public.partners;
DROP POLICY IF EXISTS "partner_referrals_read"     ON public.referrals;
DROP POLICY IF EXISTS "partner_commissions_read"   ON public.commissions;
DROP POLICY IF EXISTS "partner_payouts_read"       ON public.payouts;
DROP POLICY IF EXISTS "partner_clicks_read"        ON public.referral_clicks;

-- Partners: solo ven sus propios datos
CREATE POLICY "partner_own_read" ON public.partners
  FOR SELECT USING (auth.uid() = user_id);

-- Referrals: solo el partner propietario
CREATE POLICY "partner_referrals_read" ON public.referrals
  FOR SELECT USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Commissions: solo el partner propietario
CREATE POLICY "partner_commissions_read" ON public.commissions
  FOR SELECT USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Payouts: solo el partner propietario
CREATE POLICY "partner_payouts_read" ON public.payouts
  FOR SELECT USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Clicks: solo el partner propietario
CREATE POLICY "partner_clicks_read" ON public.referral_clicks
  FOR SELECT USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Service role bypasses RLS automatically when using SUPABASE_SERVICE_ROLE_KEY in Node.js


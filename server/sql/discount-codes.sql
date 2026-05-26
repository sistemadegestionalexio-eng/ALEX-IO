-- ============================================================
-- ALEX IO — Discount Codes / Coupon System
-- Run AFTER partner-setup.sql in Supabase SQL Editor
-- ============================================================

CREATE TABLE IF NOT EXISTS public.discount_codes (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code           VARCHAR(30)  UNIQUE NOT NULL,          -- e.g. 'CARLOS25'
    partner_id     UUID REFERENCES public.partners(id) ON DELETE SET NULL,
    discount_type  VARCHAR(20)  NOT NULL DEFAULT 'percent', -- 'percent' | 'fixed'
    discount_value NUMERIC(5,2) NOT NULL,                  -- 25 = 25% | 10 = $10
    applies_to     VARCHAR(20)  NOT NULL DEFAULT 'first_month', -- 'first_month' | 'recurring'
    max_uses       INTEGER,                                -- NULL = unlimited
    uses_count     INTEGER      NOT NULL DEFAULT 0,
    min_plan       VARCHAR(20),                            -- optional: 'pro' restricts to pro+
    active         BOOLEAN      NOT NULL DEFAULT true,
    valid_until    TIMESTAMPTZ,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Usage log: which tenant used which code
CREATE TABLE IF NOT EXISTS public.discount_code_uses (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code_id      UUID NOT NULL REFERENCES public.discount_codes(id) ON DELETE CASCADE,
    tenant_id    UUID NOT NULL,
    plan_key     VARCHAR(20) NOT NULL,
    amount_saved NUMERIC(10,2) NOT NULL,
    used_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_discount_codes_code      ON public.discount_codes(code);
CREATE INDEX IF NOT EXISTS idx_discount_codes_partner   ON public.discount_codes(partner_id);
CREATE INDEX IF NOT EXISTS idx_discount_uses_code       ON public.discount_code_uses(code_id);
CREATE INDEX IF NOT EXISTS idx_discount_uses_tenant     ON public.discount_code_uses(tenant_id);

-- RLS
ALTER TABLE public.discount_codes      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discount_code_uses  ENABLE ROW LEVEL SECURITY;

-- Partners can read their own codes
DROP POLICY IF EXISTS "partner_own_codes" ON public.discount_codes;
CREATE POLICY "partner_own_codes" ON public.discount_codes
  FOR SELECT USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Partners can see uses of their own codes
DROP POLICY IF EXISTS "partner_own_code_uses" ON public.discount_code_uses;
CREATE POLICY "partner_own_code_uses" ON public.discount_code_uses
  FOR SELECT USING (
    code_id IN (
      SELECT dc.id FROM public.discount_codes dc
      JOIN public.partners p ON dc.partner_id = p.id
      WHERE p.user_id = auth.uid()
    )
  );

-- Seed example influencer codes (edit before running in production)
-- INSERT INTO public.discount_codes (code, discount_type, discount_value, applies_to, max_uses)
-- VALUES ('INFLUENCER25', 'percent', 25, 'first_month', 100);

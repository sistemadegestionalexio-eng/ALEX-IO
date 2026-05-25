-- ============================================================
-- ALEX IO — Billing Setup SQL
-- Run this ONCE in Supabase SQL Editor before deploying billing
-- ============================================================

-- 1. Extend subscription_status CHECK to include billing states
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_subscription_status_check;
ALTER TABLE public.users
  ADD CONSTRAINT users_subscription_status_check
  CHECK (subscription_status IN ('active', 'cancelled', 'expired', 'grace_period', 'suspended'));

-- 2. Billing columns (idempotent — safe to run multiple times)
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS stripe_customer_id      TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS stripe_subscription_id  TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS paypal_subscription_id  TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS mp_subscription_id      TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS payment_provider        TEXT; -- 'stripe'|'mercadopago'|'paypal'
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS last_payment_at         TIMESTAMPTZ;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS grace_period_ends_at    TIMESTAMPTZ;

-- 3. Performance indexes
CREATE INDEX IF NOT EXISTS idx_users_subscription_ends  ON public.users(subscription_ends_at);
CREATE INDEX IF NOT EXISTS idx_users_status             ON public.users(subscription_status);
CREATE INDEX IF NOT EXISTS idx_users_stripe_customer    ON public.users(stripe_customer_id);
CREATE INDEX IF NOT EXISTS idx_users_paypal_sub         ON public.users(paypal_subscription_id);

-- 4. Atomic message increment (avoids race conditions across concurrent webhooks)
CREATE OR REPLACE FUNCTION increment_messages_used(p_tenant_id UUID)
RETURNS TABLE(used INTEGER, limit_val INTEGER, allowed BOOLEAN)
LANGUAGE plpgsql
AS $$
DECLARE
  v_used  INTEGER;
  v_limit INTEGER;
BEGIN
  UPDATE public.users
  SET monthly_messages_used = monthly_messages_used + 1,
      updated_at = NOW()
  WHERE id = p_tenant_id
  RETURNING monthly_messages_used, monthly_message_limit
  INTO v_used, v_limit;

  RETURN QUERY SELECT v_used, v_limit, (v_used <= v_limit);
END;
$$;

-- 5. SuperAdmin billing overview (used by SuperAdminDashboard)
CREATE OR REPLACE VIEW v_billing_overview AS
SELECT
  id,
  email,
  company_name,
  plan,
  subscription_status,
  monthly_messages_used,
  monthly_message_limit,
  ROUND((monthly_messages_used::NUMERIC / NULLIF(monthly_message_limit, 0)) * 100, 1) AS usage_pct,
  subscription_ends_at,
  grace_period_ends_at,
  payment_provider,
  last_payment_at,
  stripe_customer_id,
  paypal_subscription_id,
  mp_subscription_id
FROM public.users
ORDER BY created_at DESC;

-- ============================================================
-- VERIFY: Run these queries to confirm setup
-- SELECT * FROM v_billing_overview LIMIT 5;
-- SELECT increment_messages_used('<your-tenant-uuid>');
-- ============================================================

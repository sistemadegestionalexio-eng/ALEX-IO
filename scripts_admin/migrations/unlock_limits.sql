-- ============================================================================
-- SQL Script to Unlock All Bot & Message Limits for the User
-- Run this in the Supabase SQL Editor to bypass all quotas for your bots.
-- ============================================================================

-- 1. Ensure your user has the maximum plan in the 'users' table
UPDATE auth.users SET raw_user_meta_data = jsonb_set(COALESCE(raw_user_meta_data, '{}'::jsonb), '{plan}', '"ENTERPRISE"');

-- 2. Give unlimited message quota to all tenants in the billing tables
UPDATE public.users 
SET monthly_message_limit = 999999,
    plan = 'ENTERPRISE'
WHERE plan != 'ENTERPRISE' OR monthly_message_limit < 999999;

-- 3. Increase plan limits in the 'tenant_usage_metrics' table (used by alexBrain)
UPDATE public.tenant_usage_metrics
SET plan_limit = 999999
WHERE plan_limit < 999999;

-- 4. Just in case, if your user isn't in public.users yet, this function will fix it:
CREATE OR REPLACE FUNCTION public.sync_auth_users()
RETURNS void AS $$
BEGIN
    INSERT INTO public.users (id, email, plan, monthly_message_limit)
    SELECT id, email, 'ENTERPRISE', 999999
    FROM auth.users
    ON CONFLICT (id) DO UPDATE 
    SET plan = 'ENTERPRISE', monthly_message_limit = 999999;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

SELECT public.sync_auth_users();

-- DONE! Your bots will no longer say they reached the maximum limit.

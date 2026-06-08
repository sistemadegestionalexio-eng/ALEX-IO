-- ============================================================
-- Control Center Schema — ALEX IO v5
-- Ejecutar en Supabase Dashboard → SQL Editor
-- ============================================================

-- Workers table (si no existe)
CREATE TABLE IF NOT EXISTS workers (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    url          TEXT NOT NULL,
    max_bots     INTEGER DEFAULT 20,
    current_bots INTEGER DEFAULT 0,
    region       TEXT DEFAULT 'us-east',
    status       TEXT DEFAULT 'active' CHECK (status IN ('active','full','maintenance','offline')),
    created_at   TIMESTAMPTZ DEFAULT NOW(),
    updated_at   TIMESTAMPTZ DEFAULT NOW()
);

-- worker_id column in users
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS worker_id TEXT REFERENCES workers(id);

-- Promotions log
CREATE TABLE IF NOT EXISTS promotions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL,
    type        TEXT NOT NULL,
    description TEXT,
    applied_by  TEXT,
    expires_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_promotions_tenant ON promotions(tenant_id);

-- Plan configs (for dynamic pricing)
CREATE TABLE IF NOT EXISTS plan_configs (
    plan_key      TEXT PRIMARY KEY,
    price_usd     NUMERIC DEFAULT 0,
    discount_pct  INTEGER DEFAULT 0,
    message_limit INTEGER DEFAULT 0,
    updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- Seed default plan configs
INSERT INTO plan_configs (plan_key, price_usd, discount_pct, message_limit)
VALUES
    ('starter',    39,  0, 1500),
    ('pro',        147, 0, 15000),
    ('enterprise', 297, 0, 40000)
ON CONFLICT (plan_key) DO NOTHING;

-- Function to increment user credits atomically
CREATE OR REPLACE FUNCTION increment_user_credits(p_user_id TEXT, p_credits INTEGER)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE public.users
    SET campaign_credits_balance = COALESCE(campaign_credits_balance, 0) + p_credits,
        updated_at = NOW()
    WHERE id = p_user_id::uuid;
END;
$$;

-- Function to update worker bot count
CREATE OR REPLACE FUNCTION decrement_worker_bots(p_worker_id TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE workers
    SET current_bots = GREATEST(0, current_bots - 1),
        updated_at = NOW()
    WHERE id = p_worker_id;
END;
$$;

CREATE OR REPLACE FUNCTION increment_worker_bots(p_worker_id TEXT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE workers
    SET current_bots = current_bots + 1,
        updated_at = NOW()
    WHERE id = p_worker_id;
END;
$$;

-- RLS
ALTER TABLE promotions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE workers      ENABLE ROW LEVEL SECURITY;

-- webchat_config column for storing widget customization per tenant
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS webchat_config JSONB DEFAULT '{}';

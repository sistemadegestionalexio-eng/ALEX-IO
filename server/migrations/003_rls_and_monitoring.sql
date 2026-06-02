-- ============================================================================
-- ALEX IO — Row Level Security (RLS) Policies
-- ============================================================================
-- Purpose: Ensures tenant isolation at the database level.
-- The backend uses SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS).
-- These policies protect against direct frontend/anon-key access.
-- Run this in your Supabase SQL Editor (Dashboard → SQL Editor → New Query).
-- ============================================================================

-- ── 1. Enable RLS on all tenant-facing tables ────────────────────────────────

ALTER TABLE IF EXISTS bots ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS bot_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS whatsapp_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS customer_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS commissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS referrals ENABLE ROW LEVEL SECURITY;

-- ── 2. Policies for `bots` ───────────────────────────────────────────────────
-- Tenants can only see/modify their own bots.

CREATE POLICY IF NOT EXISTS "Tenants can view own bots"
  ON bots FOR SELECT
  USING (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can insert own bots"
  ON bots FOR INSERT
  WITH CHECK (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can update own bots"
  ON bots FOR UPDATE
  USING (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can delete own bots"
  ON bots FOR DELETE
  USING (tenant_id = auth.uid());

-- ── 3. Policies for `bot_configs` ────────────────────────────────────────────

CREATE POLICY IF NOT EXISTS "Tenants can view own bot_configs"
  ON bot_configs FOR SELECT
  USING (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can insert own bot_configs"
  ON bot_configs FOR INSERT
  WITH CHECK (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can update own bot_configs"
  ON bot_configs FOR UPDATE
  USING (tenant_id = auth.uid());

-- ── 4. Policies for `leads` ─────────────────────────────────────────────────

CREATE POLICY IF NOT EXISTS "Tenants can view own leads"
  ON leads FOR SELECT
  USING (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can insert own leads"
  ON leads FOR INSERT
  WITH CHECK (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can update own leads"
  ON leads FOR UPDATE
  USING (tenant_id = auth.uid());

-- ── 5. Policies for `whatsapp_sessions` ──────────────────────────────────────

CREATE POLICY IF NOT EXISTS "Tenants can view own sessions"
  ON whatsapp_sessions FOR SELECT
  USING (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can update own sessions"
  ON whatsapp_sessions FOR UPDATE
  USING (tenant_id = auth.uid());

-- ── 6. Policies for `messages` ───────────────────────────────────────────────

CREATE POLICY IF NOT EXISTS "Tenants can view own messages"
  ON messages FOR SELECT
  USING (tenant_id = auth.uid());

-- ── 7. Policies for `customer_memories` ──────────────────────────────────────
-- customer_memories may not have tenant_id directly; link through bot_id if needed.
-- If tenant_id column exists:

CREATE POLICY IF NOT EXISTS "Tenants can view own memories"
  ON customer_memories FOR SELECT
  USING (tenant_id = auth.uid());

CREATE POLICY IF NOT EXISTS "Tenants can insert own memories"
  ON customer_memories FOR INSERT
  WITH CHECK (tenant_id = auth.uid());

-- ── 8. Usage alerts table (for messageLimit threshold tracking) ──────────────

CREATE TABLE IF NOT EXISTS usage_alerts (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id   UUID NOT NULL,
  threshold   INT NOT NULL,
  used        INT NOT NULL,
  limit_val   INT NOT NULL,
  severity    TEXT NOT NULL DEFAULT 'warning',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE IF EXISTS usage_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY IF NOT EXISTS "Tenants can view own usage_alerts"
  ON usage_alerts FOR SELECT
  USING (tenant_id = auth.uid());

-- ── 9. Error logs table (for errorTracker.js Supabase fallback) ──────────────

CREATE TABLE IF NOT EXISTS error_logs (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  error_message TEXT NOT NULL,
  error_stack   TEXT,
  severity      TEXT NOT NULL DEFAULT 'error',
  source        TEXT,
  tenant_id     UUID,
  channel       TEXT,
  metadata      JSONB,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- error_logs is primarily for internal use (service_role), so RLS is optional.
-- But we enable it and allow service_role to insert freely.
ALTER TABLE IF EXISTS error_logs ENABLE ROW LEVEL SECURITY;

-- ── 10. Index for common queries ─────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_usage_alerts_tenant ON usage_alerts(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_tenant ON error_logs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_severity ON error_logs(severity, created_at DESC);

-- ============================================================================
-- DONE. All tenant-facing tables now enforce row-level isolation.
-- The backend (service_role key) bypasses RLS automatically.
-- ============================================================================

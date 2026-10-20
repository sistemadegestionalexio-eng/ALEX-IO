-- ============================================================
-- ALEX IO V5: TELEMETRY AND ADMIN AUDIT LOGS
-- ============================================================

-- 1. Tenant Daily Telemetry Table
CREATE TABLE IF NOT EXISTS public.tenant_telemetry_daily (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL, -- Coincides with tenant_id / user_id from other tables
    day DATE DEFAULT CURRENT_DATE,
    total_messages INTEGER DEFAULT 0,
    total_tokens INTEGER DEFAULT 0,
    avg_latency_ms INTEGER DEFAULT 0,
    cost_usd NUMERIC(10, 4) DEFAULT 0.0000,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, day)
);

-- Indices for telemetry performance
CREATE INDEX IF NOT EXISTS idx_telemetry_tenant_day ON public.tenant_telemetry_daily(tenant_id, day);

-- Enable Row Level Security (RLS) on Telemetry
ALTER TABLE public.tenant_telemetry_daily ENABLE ROW LEVEL SECURITY;

-- RLS Isolation Policy
DROP POLICY IF EXISTS "Tenant isolation on telemetry" ON public.tenant_telemetry_daily;
CREATE POLICY "Tenant isolation on telemetry" ON public.tenant_telemetry_daily FOR ALL
    USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

-- Service Role Bypass Policy
DROP POLICY IF EXISTS "Service Role full access on telemetry" ON public.tenant_telemetry_daily;
-- 21 oct 2026: `TO service_role` agregado -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
CREATE POLICY "Service Role full access on telemetry" ON public.tenant_telemetry_daily FOR ALL TO service_role USING (true);


-- 2. Telemetry Retrieval RPC Function
CREATE OR REPLACE FUNCTION get_tenant_telemetry_last_days(
    p_tenant_id TEXT,
    p_days INTEGER DEFAULT 30
)
RETURNS TABLE(
    day DATE,
    total_messages INTEGER,
    total_tokens INTEGER,
    avg_latency_ms INTEGER,
    cost_usd NUMERIC
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        t.day,
        t.total_messages,
        t.total_tokens,
        t.avg_latency_ms,
        t.cost_usd
    FROM tenant_telemetry_daily t
    WHERE t.tenant_id = p_tenant_id
        AND t.day >= CURRENT_DATE - (p_days || ' days')::INTERVAL
    ORDER BY t.day DESC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;


-- 3. Superadmin Immutable Audit Logs Table
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_email TEXT NOT NULL,
    action TEXT NOT NULL,
    target_tenant_id TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for auditing retrieval
CREATE INDEX IF NOT EXISTS idx_audit_created_at ON public.admin_audit_logs(created_at DESC);

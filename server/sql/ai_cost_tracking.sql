-- ============================================================
-- AI Cost Tracking Schema — ALEX IO v5
-- Ejecutar en Supabase Dashboard → SQL Editor
-- ============================================================

-- Tabla de logs de uso de IA
CREATE TABLE IF NOT EXISTS ai_usage_logs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    TEXT NOT NULL,
    instance_id  TEXT,
    message_id   TEXT,
    provider     TEXT NOT NULL,  -- openai | gemini | anthropic | deepseek
    model        TEXT NOT NULL,
    tokens_in    INTEGER DEFAULT 0,
    tokens_out   INTEGER DEFAULT 0,
    total_tokens INTEGER DEFAULT 0,
    cost_usd     NUMERIC(12, 6) DEFAULT 0,
    created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant    ON ai_usage_logs(tenant_id);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created   ON ai_usage_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_provider  ON ai_usage_logs(provider);

ALTER TABLE ai_usage_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Tenant isolation on ai_usage_logs"
ON ai_usage_logs FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

-- Columnas de billing en users (agregar si no existen)
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ai_spend_usd    NUMERIC(12, 4) DEFAULT 0;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS ai_tokens_total BIGINT DEFAULT 0;

-- Función atómica para incrementar el gasto de IA del tenant
CREATE OR REPLACE FUNCTION increment_ai_spend(
    p_tenant_id TEXT,
    p_cost_usd  NUMERIC,
    p_tokens    INTEGER
)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE public.users
    SET ai_spend_usd    = COALESCE(ai_spend_usd, 0)    + p_cost_usd,
        ai_tokens_total = COALESCE(ai_tokens_total, 0) + p_tokens,
        updated_at      = NOW()
    WHERE id = p_tenant_id::uuid;
END;
$$;

-- Vista para SuperAdmin — costo por tenant en los últimos 30 días
CREATE OR REPLACE VIEW v_ai_cost_summary AS
SELECT
    tenant_id,
    provider,
    model,
    COUNT(*)                    AS message_count,
    SUM(tokens_in)              AS total_tokens_in,
    SUM(tokens_out)             AS total_tokens_out,
    SUM(total_tokens)           AS total_tokens,
    ROUND(SUM(cost_usd)::NUMERIC, 4) AS total_cost_usd
FROM ai_usage_logs
WHERE created_at >= NOW() - INTERVAL '30 days'
GROUP BY tenant_id, provider, model
ORDER BY total_cost_usd DESC;

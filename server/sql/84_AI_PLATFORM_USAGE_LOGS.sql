-- ============================================================
-- AI Platform Usage Logs — ALEX IO v5
-- 18 nov 2026 (A7, corrección de verdict del dueño)
-- ============================================================
--
-- ai_usage_logs.tenant_id es TEXT NOT NULL (ver ai_cost_tracking.sql) --
-- no acepta NULL, así que el costo de IA que no pertenece a ningún
-- tenant (hoy: Jarvis, herramienta interna de SuperAdmin sin contexto de
-- tenant -- ver jarvisOrchestrator.js / jarvisRoutes.js) NO puede vivir
-- en esa tabla con un tenant_id NULL + flag. Va en una tabla separada.
--
-- Decisión explícita del dueño: esto es para VISIBILIDAD de costo
-- interno, no para facturar. Por eso:
--   1. No hay tenant_id, ni siquiera una columna "fake" -- un valor
--      inventado contaminaría cualquier reporte que agrupe por tenant.
--   2. No hay ningún trigger/función que toque gasto de ningún tenant
--      (compárese con increment_ai_spend() de ai_cost_tracking.sql, que
--      esta tabla NO llama en ningún lado).
--   3. Queda fuera de v_ai_cost_summary (ai_usage_logs) por construcción
--      -- es una tabla distinta, no un filtro -- así que ningún dashboard
--      de tenant puede verla por accidente.
--   4. RLS habilitado SIN policies: nadie except el service role (que
--      bypassea RLS) puede leer ni escribir. Ni anon ni authenticated
--      tienen una policy que les dé acceso.
CREATE TABLE IF NOT EXISTS ai_platform_usage_logs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source       TEXT NOT NULL,  -- qué feature de plataforma generó el gasto, ej. 'jarvis'
    instance_id  TEXT,
    message_id   TEXT,
    provider     TEXT NOT NULL,  -- openai | gemini | anthropic | minimax | deepseek
    model        TEXT NOT NULL,
    tokens_in    INTEGER DEFAULT 0,
    tokens_out   INTEGER DEFAULT 0,
    total_tokens INTEGER DEFAULT 0,
    cost_usd     NUMERIC(12, 6) DEFAULT 0,
    created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_platform_usage_source   ON ai_platform_usage_logs(source);
CREATE INDEX IF NOT EXISTS idx_ai_platform_usage_created  ON ai_platform_usage_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_platform_usage_provider ON ai_platform_usage_logs(provider);

ALTER TABLE ai_platform_usage_logs ENABLE ROW LEVEL SECURITY;
-- A propósito, sin ninguna CREATE POLICY: default-deny para anon/authenticated.
-- Solo el service role (supabaseAdmin/supabase con SERVICE_ROLE_KEY, que
-- bypassea RLS) puede escribir desde el backend o leer desde SuperAdmin.

-- Vista de resumen para SuperAdmin -- costo interno de plataforma por
-- fuente/proveedor en los últimos 30 días. Deliberadamente separada de
-- v_ai_cost_summary (que es por tenant) para que no se puedan mezclar
-- por error en un mismo reporte.
CREATE OR REPLACE VIEW v_ai_platform_cost_summary AS
SELECT
    source,
    provider,
    model,
    COUNT(*)                         AS message_count,
    SUM(tokens_in)                   AS total_tokens_in,
    SUM(tokens_out)                  AS total_tokens_out,
    SUM(total_tokens)                AS total_tokens,
    ROUND(SUM(cost_usd)::NUMERIC, 4) AS total_cost_usd
FROM ai_platform_usage_logs
WHERE created_at >= NOW() - INTERVAL '30 days'
GROUP BY source, provider, model
ORDER BY total_cost_usd DESC;

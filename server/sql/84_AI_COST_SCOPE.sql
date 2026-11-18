-- ============================================================
-- AI Cost Tracking — scope de plataforma (ALEX IO v5)
-- 18 nov 2026 (A7, segunda corrección de verdict del dueño)
-- ============================================================
--
-- Primera versión de este ítem creaba una tabla separada
-- (ai_platform_usage_logs). El dueño la rechazó explícitamente: "los
-- costos quedarían en dos lugares y nadie suma". El diseño correcto es
-- UNA sola tabla (ai_usage_logs) con una columna `scope` que distingue
-- gasto de tenant real de gasto interno de plataforma (hoy: Jarvis, sin
-- tenantId -- ver jarvisOrchestrator.js). Objetivo: poder responder
-- "cuánto cuesta cada cliente y cuánto paga", todo en un solo lugar.
--
-- tenant_id pasa a NULLABLE (antes TEXT NOT NULL en ai_cost_tracking.sql)
-- -- scope='platform' nunca tiene tenant_id. El segundo CHECK de abajo
-- garantiza que scope='tenant' (el default, el comportamiento histórico)
-- siga exigiendo tenant_id, así que ninguna fila de cliente real puede
-- colarse sin uno.
ALTER TABLE ai_usage_logs ALTER COLUMN tenant_id DROP NOT NULL;

ALTER TABLE ai_usage_logs ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'tenant';

ALTER TABLE ai_usage_logs DROP CONSTRAINT IF EXISTS ai_usage_logs_scope_check;
ALTER TABLE ai_usage_logs ADD CONSTRAINT ai_usage_logs_scope_check
    CHECK (scope IN ('tenant', 'platform'));

ALTER TABLE ai_usage_logs DROP CONSTRAINT IF EXISTS ai_usage_logs_tenant_scope_check;
ALTER TABLE ai_usage_logs ADD CONSTRAINT ai_usage_logs_tenant_scope_check
    CHECK (scope = 'platform' OR tenant_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_ai_usage_scope ON ai_usage_logs(scope);

-- La policy de RLS existente (ai_cost_tracking.sql) ya queda segura sin
-- tocarla: compara tenant_id contra el uid/claim del JWT, y `NULL = x`
-- nunca es true en SQL -- una fila scope='platform' (tenant_id NULL) no
-- hace match con ningún tenant real, así que ya es invisible para
-- cualquier cliente. Solo el service role (que bypassea RLS) la ve.

-- Vista para SuperAdmin: costo total por scope, por proveedor y por mes
-- -- pedida explícitamente por el dueño para poder responder "cuánto
-- cuesta cada cliente y cuánto paga" sin mezclar tenant con plataforma.
CREATE OR REPLACE VIEW v_ai_cost_by_scope_monthly AS
SELECT
    scope,
    provider,
    date_trunc('month', created_at) AS month,
    COUNT(*)                         AS message_count,
    SUM(tokens_in)                   AS total_tokens_in,
    SUM(tokens_out)                  AS total_tokens_out,
    SUM(total_tokens)                AS total_tokens,
    ROUND(SUM(cost_usd)::NUMERIC, 4) AS total_cost_usd
FROM ai_usage_logs
GROUP BY scope, provider, date_trunc('month', created_at)
ORDER BY month DESC, total_cost_usd DESC;

-- v_ai_cost_summary (ai_cost_tracking.sql) agrupa por tenant_id sin
-- filtrar scope -- hoy es inofensivo (una fila scope='platform' tiene
-- tenant_id NULL, y NULL nunca agrupa junto a un tenant_id real), pero
-- se deja explícito para el próximo que la lea: esa vista solo puede
-- mostrar tenants reales porque tenant_id IS NOT NULL ya implica
-- scope='tenant' (constraint de arriba), nunca por filtrar a mano.

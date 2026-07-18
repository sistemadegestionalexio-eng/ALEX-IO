-- ============================================================
-- 25_FIX_TELEMETRY_RACE_CONDITION.sql
-- flushDailyTelemetry() (server/services/observability.js) acumula stats
-- SOLO en memoria de cada proceso, y a las 23:59 hacía un .upsert() que
-- REEMPLAZA la fila de tenant_telemetry_daily -- en modo multi-instancia
-- (Render + DigitalOcean), si dos procesos flushean el mismo tenant/día,
-- el segundo pisa por completo los datos del primero (last-write-wins),
-- perdiendo telemetría parcial. No es plata ni mensajes duplicados a
-- clientes, solo analítica -- pero se corrige igual con una RPC de
-- incremento atómico en vez de reemplazo. Ejecutar en Supabase Dashboard
-- -> SQL Editor.
-- ============================================================

-- 1. Columna aditiva para poder recalcular avg_latency_ms de verdad tras
--    sumar -- antes solo se guardaba el promedio ya calculado por una
--    sola instancia, imposible de combinar correctamente con el de otra.
ALTER TABLE public.tenant_telemetry_daily ADD COLUMN IF NOT EXISTS latency_sum_ms BIGINT DEFAULT 0;

-- 2. RPC de incremento atómico -- el UPDATE del ON CONFLICT se resuelve
--    con el lock de fila de Postgres, así que dos llamadas concurrentes
--    (una por instancia) se serializan solas, sin pisarse.
CREATE OR REPLACE FUNCTION public.increment_tenant_telemetry_daily(
    p_tenant_id TEXT,
    p_day DATE,
    p_messages INTEGER,
    p_tokens INTEGER,
    p_latency_sum_ms BIGINT,
    p_cost_usd NUMERIC
) RETURNS void AS $$
BEGIN
    INSERT INTO public.tenant_telemetry_daily (tenant_id, day, total_messages, total_tokens, latency_sum_ms, avg_latency_ms, cost_usd)
    VALUES (
        p_tenant_id, p_day, p_messages, p_tokens, p_latency_sum_ms,
        CASE WHEN p_messages > 0 THEN ROUND(p_latency_sum_ms::NUMERIC / p_messages) ELSE 0 END,
        p_cost_usd
    )
    ON CONFLICT (tenant_id, day) DO UPDATE SET
        total_messages = tenant_telemetry_daily.total_messages + EXCLUDED.total_messages,
        total_tokens   = tenant_telemetry_daily.total_tokens + EXCLUDED.total_tokens,
        latency_sum_ms = tenant_telemetry_daily.latency_sum_ms + EXCLUDED.latency_sum_ms,
        cost_usd       = tenant_telemetry_daily.cost_usd + EXCLUDED.cost_usd,
        avg_latency_ms = CASE
            WHEN (tenant_telemetry_daily.total_messages + EXCLUDED.total_messages) > 0
            THEN ROUND((tenant_telemetry_daily.latency_sum_ms + EXCLUDED.latency_sum_ms)::NUMERIC / (tenant_telemetry_daily.total_messages + EXCLUDED.total_messages))
            ELSE 0
        END;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.increment_tenant_telemetry_daily TO service_role;

-- ✅ DONE.

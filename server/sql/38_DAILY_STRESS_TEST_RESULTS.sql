-- Historial de las corridas diarias del test de estrés automático
-- (infraestructura + alucinación/contexto + latencia + frustración/handoff)
-- pedido por el dueño para tener visibilidad de tendencia a medida que
-- crece la base de clientes, en vez de solo un chequeo puntual manual.
-- Solo lo escribe el backend (service_role) -- sin políticas para
-- anon/authenticated, mismo criterio que pending_signups/team_members.
CREATE TABLE IF NOT EXISTS public.daily_stress_test_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Infraestructura (leído del circuit breaker real, sin costo de API)
    supabase_latency_ms INTEGER,
    redis_latency_ms INTEGER,
    ai_providers JSONB,

    -- Test de latencia: un mensaje real de punta a punta
    message_latency_ms INTEGER,

    -- Test de alucinación/contexto (3 mensajes cruzados + juez IA barato)
    hallucination_detected BOOLEAN,
    hallucination_detail TEXT,

    -- Test de frustración/handoff (determinístico: botPaused === true)
    frustration_handoff_ok BOOLEAN,

    -- Resumen
    overall_status TEXT NOT NULL DEFAULT 'ok' CHECK (overall_status IN ('ok', 'degraded', 'failed')),
    alert_sent BOOLEAN NOT NULL DEFAULT false,
    raw_details JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daily_stress_test_run_at
    ON public.daily_stress_test_results (run_at DESC);

ALTER TABLE public.daily_stress_test_results ENABLE ROW LEVEL SECURITY;

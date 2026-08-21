-- ============================================================
-- 41_AI_PROVIDER_CREDIT_LOADS.sql
-- Panel de "Créditos de IA" en SuperAdmin: registra cada carga de saldo
-- real que el dueño hace en OpenAI/Gemini/DeepSeek/MiniMax/Claude, para
-- poder comparar "cuánto cargué" contra "cuánto gastó realmente" (leído
-- de la tabla ya existente `ai_usage_logs`, poblada por
-- server/services/aiCostTracker.js) y avisar cuando el saldo estimado
-- se está por acabar -- distinguiendo eso de "la API está caída"
-- (diagnóstico real ya existente en GET /api/admin/test-ai-providers).
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.ai_provider_credit_loads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider TEXT NOT NULL,
    amount_usd NUMERIC(10,2) NOT NULL CHECK (amount_usd > 0),
    note TEXT,
    loaded_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_provider_credit_loads_provider
    ON public.ai_provider_credit_loads (provider, created_at DESC);

ALTER TABLE public.ai_provider_credit_loads ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon/authenticated -- solo el backend (service_role)
-- la toca, mismo criterio que team_members/pending_signups.

-- ✅ DONE.

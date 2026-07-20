-- 28_LEARNING_SYSTEM_SCHEMA.sql
-- ALEX IO aprende de las respuestas de los clientes -- aprendizaje continuo
-- por bot individual, siempre activo (sin toggle de apagado, a pedido
-- explícito del dueño: "hasta los médicos tienen que aprender todo el
-- tiempo"). Aditivo, no rompe nada existente.

-- Cada par (respuesta del bot -> reacción del cliente) clasificado.
CREATE TABLE IF NOT EXISTS public.response_outcomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    instance_id TEXT NOT NULL,
    remote_jid TEXT NOT NULL,
    bot_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    customer_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
    bot_message_summary TEXT,
    customer_reaction_summary TEXT,
    outcome TEXT NOT NULL, -- positive_engagement, objection, objection_resolved, abandonment_risk, frustration, escalation_request, conversion_signal, neutral
    outcome_score INTEGER NOT NULL DEFAULT 0, -- -10 a +10
    signals JSONB NOT NULL DEFAULT '[]',
    context_type TEXT, -- greeting, qualification, objection_handling, closing, support
    response_time_seconds INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_response_outcomes_tenant_instance
    ON public.response_outcomes (tenant_id, instance_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_response_outcomes_outcome
    ON public.response_outcomes (tenant_id, instance_id, outcome);

ALTER TABLE public.response_outcomes ENABLE ROW LEVEL SECURITY;

-- Patrones sintetizados a partir de los outcomes acumulados.
CREATE TABLE IF NOT EXISTS public.learned_patterns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    instance_id TEXT NOT NULL,
    pattern_type TEXT NOT NULL, -- winning_tactic, losing_tactic, objection_rebuttal, engagement_hook
    description TEXT NOT NULL,
    sample_count INTEGER NOT NULL DEFAULT 1,
    success_rate REAL NOT NULL DEFAULT 0.0,
    context_type TEXT,
    example_bot_message TEXT,
    example_customer_reaction TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, instance_id, pattern_type, description)
);

CREATE INDEX IF NOT EXISTS idx_learned_patterns_active
    ON public.learned_patterns (tenant_id, instance_id, is_active, success_rate DESC);

ALTER TABLE public.learned_patterns ENABLE ROW LEVEL SECURITY;

-- Cooldown de housekeeping para el cron de patternLearningService -- NO es
-- un toggle de feature (el aprendizaje siempre está activo), solo evita
-- reprocesar el mismo bot en cada tick si ya se evaluó recientemente.
ALTER TABLE public.bot_configs
    ADD COLUMN IF NOT EXISTS last_pattern_learning_check_at TIMESTAMPTZ;

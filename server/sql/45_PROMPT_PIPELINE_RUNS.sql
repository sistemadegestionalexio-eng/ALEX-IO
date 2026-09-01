-- 1 sep 2026 -- Etapa 5 del pipeline multi-LLM del Prompt Wizard (ver plan
-- en C:\Users\Admin2\.claude\plans\elegant-pondering-babbage.md).
--
-- Registra CADA corrida del pipeline nuevo (draft -> crítica x3 ->
-- validación dura -> síntesis -> reintento -> gate) para auditar sesgo de
-- proveedor con el tiempo -- distinta de `prompt_versions` (que solo
-- guarda las versiones que un usuario elige guardar/promover
-- explícitamente, no cada intento de generación).
--
-- No bloqueante: promptPipelineAuditService.js inserta en fire-and-forget
-- (setImmediate, mismo patrón que aiCostTracker.trackAIUsage) -- si esta
-- tabla no existe todavía porque la migración no corrió, el logging falla
-- en silencio (log+swallow) sin afectar la respuesta real al usuario del
-- wizard, mismo criterio que el resto del proyecto ante schema drift.

CREATE TABLE IF NOT EXISTS prompt_pipeline_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID,
    instance_id TEXT,                  -- nullable: el bot puede no existir todavía (onboarding)
    wizard_input JSONB,
    draft_blocks JSONB,
    draft_provider TEXT,
    critique_reports JSONB,            -- array de {provider, findings}
    critique_attempted TEXT[],
    critique_errors TEXT[],
    critique_unavailable BOOLEAN DEFAULT false,
    hard_validation_pre JSONB,
    synthesis_blocks JSONB,
    synthesis_provider TEXT,
    hard_validation_post JSONB,
    retried BOOLEAN DEFAULT false,
    final_status TEXT NOT NULL,        -- 'delivered' | 'needs_human_review' | 'fallback_consensus' | 'fallback_template'
    final_prompt_text TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prompt_pipeline_runs_tenant ON prompt_pipeline_runs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prompt_pipeline_runs_status ON prompt_pipeline_runs (final_status);

ALTER TABLE prompt_pipeline_runs ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon/authenticated -- mismo criterio que otras tablas
-- de auditoría interna de este proyecto (ej. pending_signups): solo
-- accesible vía supabaseAdmin (service_role), nunca desde el cliente.

-- 76_DIALER_PROMPT_REFINEMENT.sql
-- 1 noviembre 2026
--
-- Extiende el motor de refinamiento de prompts ya probado en producción
-- (prompt_refinement_queue / promptRefinementService.js, construido
-- para el prompt de WhatsApp) al dialer de voz (ventas Y cobranza) --
-- mismo patrón exacto: polling + lock, síntesis real contra transcripts
-- reales de llamadas, cola de aprobación con link firmado, nunca se
-- aplica sola. Esta es la pieza central de "Claude administra la cuenta
-- sin fricción" para el dialer.
--
-- Tabla separada (no se reusa prompt_refinement_queue) porque la clave
-- real es tenant_id + script_type, no instance_id -- el dialer no tiene
-- "instancia" de bot, el prompt vive en business_settings por tenant.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS dialer_prompt_refinement_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    script_type TEXT NOT NULL CHECK (script_type IN ('sales', 'collections')),
    current_prompt TEXT NOT NULL,
    suggested_prompt TEXT NOT NULL,
    rationale TEXT,
    confidence TEXT,
    sample_size INT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rejected', 'applied', 'expired', 'stale')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours')
);
-- Una sola sugerencia 'pending' a la vez por tenant+scriptType.
CREATE UNIQUE INDEX IF NOT EXISTS idx_dialer_refinement_one_pending
    ON dialer_prompt_refinement_queue(tenant_id, script_type)
    WHERE status = 'pending';
ALTER TABLE dialer_prompt_refinement_queue ENABLE ROW LEVEL SECURITY;

-- Transcript real de cada llamada (turnos usuario/asistente) -- sin esto
-- no hay nada real para que el motor de refinamiento analice; hoy se
-- pierde (solo vive en memoria mientras dura la llamada, confirmado 1
-- nov 2026 contra una llamada real a Gabriel).
ALTER TABLE dialer_call_log
    ADD COLUMN IF NOT EXISTS transcript JSONB;

-- Opt-in por tenant y por scriptType (mismo criterio que
-- bot_configs.prompt_refinement_enabled -- apagado por default, nunca
-- analiza/sugiere sin que el dueño lo prenda).
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS dialer_sales_refinement_enabled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS dialer_collections_refinement_enabled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS dialer_sales_refinement_checked_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS dialer_collections_refinement_checked_at TIMESTAMPTZ;

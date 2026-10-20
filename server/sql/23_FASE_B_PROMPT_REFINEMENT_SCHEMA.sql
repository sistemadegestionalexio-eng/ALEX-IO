-- ============================================================
-- 23_FASE_B_PROMPT_REFINEMENT_SCHEMA.sql
-- Fase B del rediseño del wizard de prompts (CLAUDE.md sección 52/53):
-- loop que analiza conversaciones reales y sugiere un refinamiento del
-- prompt del bot, siempre con aprobación humana por email antes de
-- aplicarse. Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

-- 1. Toggle real per-bot. No puede ir en business_settings (esa tabla es
--    UNIQUE(tenant_id), una fila por tenant, sin instance_id) -- la clave
--    real de un bot es instance_id, y bot_configs es la tabla que ya usa
--    ese patrón. Apagado por default (feature core, sin gating de plan ni
--    de compra, pero opt-in por bot).
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS prompt_refinement_enabled BOOLEAN DEFAULT false;

-- 2. Idempotencia del cron -- evita re-analizar el mismo bot todos los
--    días; mismo patrón que business_settings.last_followup_summary_at.
ALTER TABLE public.bot_configs ADD COLUMN IF NOT EXISTS last_prompt_refinement_check_at TIMESTAMPTZ;

-- 3. conversation_analyses no distingue de qué bot es cada conversación
--    (solo remote_jid+tenant_id) -- un tenant puede tener varios bots.
--    Nullable porque las filas ya existentes (análisis manuales desde el
--    botón del dashboard) no lo tienen.
ALTER TABLE public.conversation_analyses ADD COLUMN IF NOT EXISTS instance_id TEXT;
CREATE INDEX IF NOT EXISTS idx_conversation_analyses_bot_lookup ON public.conversation_analyses (tenant_id, instance_id, created_at);

-- 4. Cola de aprobación humana para sugerencias de prompt -- mismo
--    mecanismo que followup_approval_queue (Fase 3 del agente de
--    seguimiento, sección 22), pero con columnas propias de un texto de
--    prompt en vez de un mensaje de WhatsApp. El bot NUNCA cambia su
--    propio prompt solo -- siempre pasa por acá primero, con un email al
--    dueño con el texto actual vs sugerido y 2 links firmados (ver
--    server/utils/followupApprovalToken.js, extendido con un campo `kind`
--    para servir a las dos colas con la misma lógica HMAC).
CREATE TABLE IF NOT EXISTS public.prompt_refinement_queue (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         TEXT NOT NULL,
    instance_id       TEXT NOT NULL,
    current_prompt    TEXT NOT NULL,
    suggested_prompt  TEXT NOT NULL,
    rationale         TEXT,
    confidence        TEXT CHECK (confidence IN ('low', 'medium', 'high')),
    sample_size       INTEGER,
    status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'applied', 'stale')),
    created_at        TIMESTAMPTZ DEFAULT NOW(),
    expires_at        TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours'),
    resolved_at       TIMESTAMPTZ
);
ALTER TABLE public.prompt_refinement_queue ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'prompt_refinement_queue') THEN
        -- 21 oct 2026: `TO service_role` -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
        CREATE POLICY "Service Role full access" ON public.prompt_refinement_queue FOR ALL TO service_role USING (true);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_prompt_refinement_queue_status ON public.prompt_refinement_queue (tenant_id, status, expires_at);

-- 5. Como mucho UNA sugerencia pendiente por bot a la vez -- evita apilar
--    sugerencias más rápido de lo que el dueño puede revisarlas, y de
--    paso sirve como chequeo barato (una query simple) antes de gastar el
--    llamado de síntesis a la IA en un bot que ya tiene algo pendiente.
CREATE UNIQUE INDEX IF NOT EXISTS idx_prompt_refinement_one_pending_per_bot
    ON public.prompt_refinement_queue (instance_id)
    WHERE status = 'pending';

-- ✅ DONE.

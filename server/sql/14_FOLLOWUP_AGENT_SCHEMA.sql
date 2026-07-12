-- ============================================================
-- 14_FOLLOWUP_AGENT_SCHEMA.sql
-- Fase 1 del agente de seguimiento de leads/pacientes (CLAUDE.md sección 22).
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

-- 1. Marca de "ya se le mandó un seguimiento" en leads, para no repetir
--    contacto en cada corrida del agente. followup_count limita cuántas
--    veces se insiste con el mismo lead (evita el nagging indefinido).
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS last_followup_at TIMESTAMPTZ;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS followup_count INTEGER DEFAULT 0;

-- 2. Misma idea para citas: turno sin confirmar / no-show / cancelado ya
--    recibieron su mensaje de seguimiento, no se vuelve a mandar en el
--    próximo ciclo del agente.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS followup_sent_at TIMESTAMPTZ;

-- 3. El agente es un upsell pago (CLAUDE.md sección 11) -- apagado por
--    default, se prende por tenant cuando contrata el addon.
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS followup_agent_enabled BOOLEAN DEFAULT false;

-- 4. Marca persistente (no en memoria) de cuándo se mandó el último resumen
--    diario -- persistida porque con la Fase 0.1 (2+ droplets) un Map en
--    memoria por proceso duplicaría el envío desde cada droplet.
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS last_followup_summary_at TIMESTAMPTZ;

-- 5. Marca de "ya se escaló esta conversación pausada" para no re-alertar
--    al dueño en cada ciclo por la misma conversación.
ALTER TABLE public.conversation_states ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_leads_followup_lookup ON public.leads (tenant_id, last_followup_at);
CREATE INDEX IF NOT EXISTS idx_appointments_followup_lookup ON public.appointments (tenant_id, status, followup_sent_at);
CREATE INDEX IF NOT EXISTS idx_conv_states_escalation ON public.conversation_states (tenant_id, is_bot_paused, escalated_at);

-- ✅ DONE.

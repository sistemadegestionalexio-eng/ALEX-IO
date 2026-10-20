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

-- 6. Nombre real del Message Template aprobado en Meta/360dialog para cada
--    tenant que use 360dialog o Meta Cloud API (no Baileys). Sin esto, el
--    agente no puede mandar nada fuera de la ventana de 24hs para esos
--    canales -- se queda en null hasta que el tenant registre y apruebe
--    su propio template (nombres de template son por WABA, no globales).
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS whatsapp_template_appointment_name TEXT;
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS whatsapp_template_reengagement_name TEXT;
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS whatsapp_template_language TEXT DEFAULT 'es';

CREATE INDEX IF NOT EXISTS idx_leads_followup_lookup ON public.leads (tenant_id, last_followup_at);
CREATE INDEX IF NOT EXISTS idx_appointments_followup_lookup ON public.appointments (tenant_id, status, followup_sent_at);
CREATE INDEX IF NOT EXISTS idx_conv_states_escalation ON public.conversation_states (tenant_id, is_bot_paused, escalated_at);

-- ============================================================
-- FASE 2 Y 3 (11 julio 2026) -- ítems 5, 6, 7, 11, 12, 13, 14, 15, 16, 17
-- del catálogo de 19 (CLAUDE.md sección 22). El ítem 2 quedó documentado
-- como redundante con la Fase 1 (no necesita columnas nuevas). Los ítems
-- 11, 13 y 14 se consolidaron en un solo chequeo (mismo disparador: cita
-- completada), mismo criterio que ya se usó para consolidar la Fase 1.
-- ============================================================

-- 7. Ítem 6: fechas especiales (cumpleaños/aniversario). Nullable -- no
--    todos los tenants van a cargar esto, el chequeo simplemente no
--    encuentra candidatos si está vacío.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS birthday DATE;

-- 8. Ítem 7: marca de "ya se alertó al dueño por posible intención de baja
--    de este lead" -- evita re-alertar todos los días por la misma
--    conversación. Es una alerta INTERNA (al dueño), nunca le escribe
--    directo al lead -- no necesita pasar por la cola de aprobación de
--    Fase 3.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS churn_alerted_at TIMESTAMPTZ;

-- 9. Ítem 12: cada cuántos días se espera que un paciente/cliente vuelva
--    para este servicio (ej. control odontológico cada 180 días). Null =
--    no aplica seguimiento periódico para ese servicio.
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS recurrence_days INTEGER;

-- 10. Ítem 15: qué otro servicio ofrecerle a alguien que ya completó este
--     (cross-sell/upsell). Null = no hay sugerencia configurada.
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS suggested_service_id UUID REFERENCES public.services(id) ON DELETE SET NULL;

-- 11. Ítem 16: ya se le pidió reseña por este turno específico -- evita
--     pedir dos veces.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS review_requested_at TIMESTAMPTZ;

-- 11b. Ítem 15: marca separada de `followup_sent_at` a propósito -- un
--      mismo turno completado puede disparar tanto el control periódico
--      (ítem 12) como el cross-sell (ítem 15) si el servicio tiene
--      configurados los dos campos; si compartieran la misma columna, el
--      primero que corra bloquearía al otro para siempre en ese turno.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS cross_sell_sent_at TIMESTAMPTZ;

-- 12. Ítems 11+13+14 consolidados (post-consulta / seguimiento clínico /
--     NPS -- mismo disparador, cita completada): marca de que ya se
--     ENCOLÓ el check-in para aprobación humana (Fase 3), para no
--     duplicar el pedido de aprobación en cada ciclo del agente.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS checkin_queued_at TIMESTAMPTZ;

-- 13. Ítem 17: suscripciones/recurrencias de los CLIENTES del tenant (no
--     el billing de ALEX IO como SaaS, que es una tabla totalmente
--     distinta). Ej: una membresía de gimnasio, un tratamiento por
--     sesiones.
CREATE TABLE IF NOT EXISTS public.customer_subscriptions (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id                 TEXT NOT NULL,
    lead_id                   UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
    service_id                UUID REFERENCES public.services(id) ON DELETE SET NULL,
    renews_at                 TIMESTAMPTZ NOT NULL,
    status                    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'expired')),
    last_renewal_reminder_at  TIMESTAMPTZ,
    created_at                TIMESTAMPTZ DEFAULT NOW(),
    updated_at                TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE public.customer_subscriptions ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'customer_subscriptions') THEN
        -- 21 oct 2026: `TO service_role` -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
        CREATE POLICY "Service Role full access" ON public.customer_subscriptions FOR ALL TO service_role USING (true);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_customer_subscriptions_renewal ON public.customer_subscriptions (tenant_id, status, renews_at);

-- 14. Fase 3: cola de aprobación humana para los ítems sensibles (11+13+14
--     consolidados). El agente NUNCA manda estos mensajes solo -- los
--     encola acá, le manda un email al dueño con el borrador y 2 links
--     firmados (aprobar/rechazar, ver server/utils/followupApprovalToken.js),
--     y solo se envían si el dueño aprueba. Expiran a las 48hs si nadie
--     responde (no se manda nada, se descarta).
CREATE TABLE IF NOT EXISTS public.followup_approval_queue (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        TEXT NOT NULL,
    item_type        TEXT NOT NULL,
    lead_id          UUID REFERENCES public.leads(id) ON DELETE CASCADE,
    appointment_id   UUID REFERENCES public.appointments(id) ON DELETE CASCADE,
    instance_id      TEXT NOT NULL,
    phone            TEXT NOT NULL,
    draft_message    TEXT,
    template_name    TEXT,
    template_params  JSONB,
    last_message_at  TIMESTAMPTZ,
    status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'sent')),
    created_at       TIMESTAMPTZ DEFAULT NOW(),
    expires_at       TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '48 hours'),
    resolved_at      TIMESTAMPTZ
);
ALTER TABLE public.followup_approval_queue ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'followup_approval_queue') THEN
        -- 21 oct 2026: `TO service_role` -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
        CREATE POLICY "Service Role full access" ON public.followup_approval_queue FOR ALL TO service_role USING (true);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_followup_approval_queue_status ON public.followup_approval_queue (tenant_id, status, expires_at);

-- ✅ DONE.

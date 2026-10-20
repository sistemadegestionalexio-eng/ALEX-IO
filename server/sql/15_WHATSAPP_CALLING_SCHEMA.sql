-- ============================================================
-- 15_WHATSAPP_CALLING_SCHEMA.sql
-- WhatsApp Business Calling (llamadas de voz reales por WhatsApp, no
-- mensajes) vía 360dialog/Meta Cloud API para el permiso + Telnyx para
-- la señalización de audio real (SIP/WebRTC) -- upsell nuevo, separado
-- del agente de seguimiento por mensajes. Ejecutar en Supabase Dashboard
-- -> SQL Editor. Ver CLAUDE.md sección 22 (o la que corresponda al
-- documentar) para el detalle de qué está verificado contra
-- documentación real vs qué necesita confirmarse contra un webhook real.
-- ============================================================

-- 1. Configuración por tenant. Ambos campos son manuales -- no hay forma
--    de autoconfigurarlos por API todavía:
--    - `telnyx_whatsapp_calling_connection_id`: el Connection ID que
--      Telnyx genera automáticamente al activar "WhatsApp Calling" sobre
--      el número del tenant en Mission Control (dashboard de Telnyx).
--    - `whatsapp_call_permission_template_name`: el nombre del Message
--      Template aprobado por Meta que contenga un componente
--      `CALL_PERMISSION_REQUEST` -- sin esto no se puede pedir permiso
--      de llamada, que es obligatorio antes de poder llamar.
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS telnyx_whatsapp_calling_connection_id TEXT;
ALTER TABLE public.business_settings ADD COLUMN IF NOT EXISTS whatsapp_call_permission_template_name TEXT;

-- 2. Pedidos de permiso de llamada (obligatorios por política de Meta
--    antes de poder iniciar una llamada de negocio-a-usuario). Máximo 1
--    pedido cada 24hs por lead (regla de Meta, no nuestra) -- por eso
--    `requested_at` con índice, para poder chequear el cooldown.
CREATE TABLE IF NOT EXISTS public.whatsapp_call_permissions (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id          TEXT NOT NULL,
    lead_id            UUID REFERENCES public.leads(id) ON DELETE CASCADE,
    instance_id        TEXT NOT NULL,
    phone              TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'granted', 'denied', 'expired')),
    requested_at       TIMESTAMPTZ DEFAULT NOW(),
    responded_at       TIMESTAMPTZ,
    -- Una vez otorgado el permiso, Meta da 72hs para efectivamente llamar
    -- (regla de Meta) -- se calcula recién cuando llega el webhook de
    -- "granted", no al crear la fila.
    grant_expires_at   TIMESTAMPTZ
);
ALTER TABLE public.whatsapp_call_permissions ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'whatsapp_call_permissions') THEN
        -- 21 oct 2026: `TO service_role` -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
        CREATE POLICY "Service Role full access" ON public.whatsapp_call_permissions FOR ALL TO service_role USING (true);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_call_permissions_lookup ON public.whatsapp_call_permissions (tenant_id, lead_id, status, requested_at);

-- 3. Registro de llamadas reales (originadas vía Telnyx una vez que hay
--    permiso otorgado y vigente).
CREATE TABLE IF NOT EXISTS public.whatsapp_calls (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id             TEXT NOT NULL,
    lead_id               UUID REFERENCES public.leads(id) ON DELETE CASCADE,
    permission_id         UUID REFERENCES public.whatsapp_call_permissions(id) ON DELETE SET NULL,
    telnyx_call_control_id TEXT,
    status                TEXT NOT NULL DEFAULT 'initiated' CHECK (status IN ('initiated', 'ringing', 'answered', 'completed', 'failed', 'no-answer', 'busy')),
    initiated_at          TIMESTAMPTZ DEFAULT NOW(),
    answered_at           TIMESTAMPTZ,
    ended_at              TIMESTAMPTZ,
    duration_seconds      INTEGER,
    hangup_cause          TEXT
);
ALTER TABLE public.whatsapp_calls ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Service Role full access' AND tablename = 'whatsapp_calls') THEN
        -- 21 oct 2026: `TO service_role` -- ver server/sql/66_RLS_SERVICE_ROLE_SCOPE_FIX.sql.
        CREATE POLICY "Service Role full access" ON public.whatsapp_calls FOR ALL TO service_role USING (true);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_whatsapp_calls_lookup ON public.whatsapp_calls (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_whatsapp_calls_telnyx_id ON public.whatsapp_calls (telnyx_call_control_id);

-- ✅ DONE.

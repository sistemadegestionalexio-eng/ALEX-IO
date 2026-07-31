-- ============================================================
-- ALEX IO V5: Auditoría de borrados/cambios críticos en whatsapp_sessions
-- ============================================================
-- 31 julio 2026: la fila real de Messenger (provider='messenger') se
-- borró sola de esta tabla DOS veces (primera vez documentada en la
-- sección 78 de CLAUDE.md, 29 julio; segunda vez hoy, 31 julio) -- sin
-- que ninguna investigación de código haya encontrado la causa (se
-- descartaron: /meta-disconnect-all, la lógica de reusar/migrar sesión
-- en metaConnectHandler, /deauthorize, la limpieza automática de
-- sesiones de 30+ días). error_logs tampoco tiene ningún registro cerca
-- del momento -- lo que sea que la borra no tira ninguna excepción
-- capturada.
--
-- Esta migración no arregla la causa (todavía desconocida) -- crea una
-- red de captura real: cualquier DELETE o UPDATE que toque el status o
-- el external_mapping_key de una fila queda registrado con la fila
-- completa ANTES del cambio y el timestamp exacto. La próxima vez que
-- Messenger (o cualquier otro canal) desaparezca, esta tabla va a tener
-- la respuesta -- no hace falta seguir revisando el código a ciegas.
--
-- 100% aditivo -- no cambia ningún comportamiento existente, solo
-- agrega una escritura extra (en la misma transacción) cuando ocurre
-- el delete/update relevante.

CREATE TABLE IF NOT EXISTS public.whatsapp_sessions_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id TEXT,
    tenant_id TEXT,
    provider TEXT,
    operation TEXT NOT NULL, -- 'DELETE' | 'UPDATE'
    old_row JSONB,
    new_row JSONB,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_audit_occurred_at ON public.whatsapp_sessions_audit (occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_sessions_audit_instance_id ON public.whatsapp_sessions_audit (instance_id);

ALTER TABLE public.whatsapp_sessions_audit ENABLE ROW LEVEL SECURITY;
-- Sin políticas para anon/authenticated -- solo el backend (service_role,
-- que bypassa RLS) y consultas manuales del dueño en el SQL Editor la tocan.

CREATE OR REPLACE FUNCTION public.log_whatsapp_sessions_changes()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO public.whatsapp_sessions_audit (instance_id, tenant_id, provider, operation, old_row)
        VALUES (OLD.instance_id, OLD.tenant_id, OLD.provider, 'DELETE', to_jsonb(OLD));
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' AND (
        NEW.status IS DISTINCT FROM OLD.status
        OR NEW.external_mapping_key IS DISTINCT FROM OLD.external_mapping_key
        OR NEW.credentials_encrypted IS DISTINCT FROM OLD.credentials_encrypted
    ) THEN
        INSERT INTO public.whatsapp_sessions_audit (instance_id, tenant_id, provider, operation, old_row, new_row)
        VALUES (NEW.instance_id, NEW.tenant_id, NEW.provider, 'UPDATE', to_jsonb(OLD), to_jsonb(NEW));
        RETURN NEW;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_whatsapp_sessions_audit ON public.whatsapp_sessions;
CREATE TRIGGER trg_whatsapp_sessions_audit
AFTER DELETE OR UPDATE ON public.whatsapp_sessions
FOR EACH ROW EXECUTE FUNCTION public.log_whatsapp_sessions_changes();

-- Consulta útil para revisar manualmente si Messenger vuelve a
-- desaparecer (correr en el SQL Editor):
--   SELECT * FROM whatsapp_sessions_audit
--   WHERE provider IN ('messenger', 'instagram') OR instance_id ILIKE '%meta%'
--   ORDER BY occurred_at DESC LIMIT 20;

-- ============================================================
-- 70_ALERT_NOTIFICATION_RECIPIENTS.sql
--
-- 21 octubre 2026: a pedido del dueño -- antes, a qué mail avisaban el
-- test de estrés diario y la auditoría de publicaciones de Moltbook
-- dependía de SUPERADMIN_EMAILS, una variable de entorno de Render que
-- solo Claude/el dueño pueden editar entrando al dashboard. Eso mezclaba
-- dos cosas distintas: quién tiene ROL de SuperAdmin (sensible, debe
-- seguir siendo un env var -- no autoeditable desde la UI, por seguridad)
-- y a quién avisar si algo se rompe (no sensible, debería poder
-- gestionarlo el dueño mismo desde el dashboard sin pedirle a nadie que
-- le toque el .env).
--
-- Esta tabla es SOLO para lo segundo. Si queda vacía, el sistema cae de
-- vuelta a SUPERADMIN_EMAILS (fail-safe -- nunca se queda sin avisarle a
-- nadie por falta de configuración).
--
-- Mismo patrón que el resto de tablas de este proyecto -- RLS encendido,
-- sin políticas a propósito, solo accesible vía supabaseAdmin
-- (service_role bypassa RLS).
-- ============================================================

CREATE TABLE IF NOT EXISTS public.alert_notification_recipients (
    email TEXT PRIMARY KEY,
    added_by TEXT,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.alert_notification_recipients ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito -- solo accesible vía supabaseAdmin (service_role).

-- 85_PLATFORM_ALERTS.sql
-- 18 nov 2026 (A18, tanda 1 -- verdict del dueño sobre los 2 sitios de
-- "falsa seguridad" en billingRoutes.js)
--
-- increment_user_credits fallando significa que el cliente pagó y no
-- recibió sus créditos -- el mismo caso que A7, con plata. Un
-- console.error que nadie mira activamente no cierra eso: tiene que
-- quedar en un backlog real para reconciliar a mano. Tabla + helper
-- genérico (raise_platform_alert(kind, message, tenantId)) en vez de
-- una ruta artesanal por cada alerta -- ver utils/platformAlerts.js.
--
-- 100% aditiva -- no borra ni modifica filas existentes.

CREATE TABLE IF NOT EXISTS public.platform_alerts (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind        TEXT NOT NULL,
    message     TEXT NOT NULL,
    tenant_id   TEXT,            -- NULL para alertas globales (ej. plan_configs, no es de un tenant puntual)
    metadata    JSONB DEFAULT '{}',
    resolved_at TIMESTAMPTZ,
    resolved_by TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_alerts_unresolved ON public.platform_alerts (created_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_platform_alerts_tenant ON public.platform_alerts (tenant_id);

-- RLS habilitado, SIN policies -- solo el service role (que bypassea
-- RLS) escribe y lee. Mismo criterio que team_members (37): nadie, ni
-- anon ni authenticated, tiene acceso directo.
ALTER TABLE public.platform_alerts ENABLE ROW LEVEL SECURITY;

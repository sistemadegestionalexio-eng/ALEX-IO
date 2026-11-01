-- 74_TENANT_API_KEYS.sql
-- 1 noviembre 2026
--
-- API key de CUENTA COMPLETA por tenant, autogestionada desde su propio
-- dashboard (ver routes/saas/apiKeysRoutes.js) -- a diferencia de
-- engine_api_keys (63_ENGINE_API_SCHEMA.sql, acotada al producto
-- coach/tutor de Puentes Globales), esta clave tiene el MISMO alcance
-- que la sesión normal del dueño del tenant (bots, campañas, leads,
-- call center, etc.) -- pensada para que el propio tenant se la dé a su
-- propio agente externo (ej. su Claude) en vez de compartir su sesión.
--
-- Mismo criterio de seguridad ya aplicado en engine_api_keys: nunca se
-- guarda la clave en texto plano, solo su hash HMAC. RLS habilitado sin
-- políticas permisivas a propósito -- esta tabla NUNCA debe consultarse
-- vía PostgREST directo, solo desde el backend con supabaseAdmin
-- (service_role), igual que engine_api_keys.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS tenant_api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL, -- solo para mostrar en el panel ("alexio_live_a1b2c3d4...") -- nunca alcanza para reconstruir la clave real
    label TEXT,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tenant_api_keys_tenant ON tenant_api_keys(tenant_id, active);
ALTER TABLE tenant_api_keys ENABLE ROW LEVEL SECURITY;

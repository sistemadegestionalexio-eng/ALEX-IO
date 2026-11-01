-- 75_DIALER_CALL_CENTER_AGENTS.sql
-- 1 noviembre 2026
--
-- Call center humano parametrizable por tenant (ver
-- services/dialerCallCenterService.js). Reemplaza el número único de
-- transferencia (business_settings.dialer_transfer_phone_number,
-- confirmado SIN configurar y SIN uso real en ninguna llamada de esta
-- sesión -- 1 nov 2026) por una lista real de agentes humanos con orden
-- de timbrado, para que el dialer (sales/collections) pueda transferir
-- un lead ya calificado a una persona real.
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS dialer_human_agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone_number TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    ring_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dialer_human_agents_tenant ON dialer_human_agents(tenant_id, active, ring_order);
ALTER TABLE dialer_human_agents ENABLE ROW LEVEL SECURITY;

-- Horario de atención del call center -- reusa business_settings.timezone
-- (ya existente, ver sección 12 de CLAUDE.md/getTenantTimezone()) en vez
-- de agregar otra columna de timezone redundante. NULL/NULL = sin
-- restricción horaria (siempre disponible), default seguro.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS dialer_call_center_hours_start TEXT,
    ADD COLUMN IF NOT EXISTS dialer_call_center_hours_end TEXT;

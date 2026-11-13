-- 81_ARM_ACCOUNT_MANAGEMENT.sql
-- 13 noviembre 2026
--
-- ARM-Cuenta (Account Relationship Management) -- segunda mitad de "ARM"
-- del roadmap, DISTINTA de ARM-Agente (80_AGENT_ACTION_LOG.sql, auditoría
-- de agentes de IA). Esta es un término real de ventas B2B, sin ninguna
-- relación con IA: gestión de cuentas estratégicas/clave de ALEX IO --
-- clientes grandes, revendedores, agencias -- contactos clave, riesgo de
-- renovación/churn, plan de crecimiento, dueño interno asignado.
-- Herramienta 100% interna de SuperAdmin, no visible para el tenant.
--
-- Mismo criterio de acceso que tenant_api_keys (74_TENANT_API_KEYS.sql):
-- RLS habilitado SIN políticas permisivas -- solo se consulta desde el
-- backend con supabaseAdmin (service_role), vía
-- server/routes/superadmin/accountsRoutes.js (gate requireSuperAdmin).
--
-- 100% aditiva, no toca ninguna fila existente.

CREATE TABLE IF NOT EXISTS strategic_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL UNIQUE, -- un tenant tiene a lo sumo un registro de cuenta estratégica
    account_tier TEXT NOT NULL DEFAULT 'standard',   -- 'standard' | 'key_account' | 'reseller' | 'agency'
    key_contacts JSONB DEFAULT '[]'::jsonb,          -- [{name, role, email, phone}]
    renewal_date DATE,
    churn_risk TEXT NOT NULL DEFAULT 'low',          -- 'low' | 'medium' | 'high'
    churn_risk_notes TEXT,
    growth_plan TEXT,
    assigned_owner TEXT,                             -- CSM/responsable interno, texto libre
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_strategic_accounts_tenant ON strategic_accounts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_strategic_accounts_renewal ON strategic_accounts(renewal_date);
CREATE INDEX IF NOT EXISTS idx_strategic_accounts_churn ON strategic_accounts(churn_risk);

ALTER TABLE strategic_accounts ENABLE ROW LEVEL SECURITY;

-- Timeline de interacciones por cuenta estratégica (notas internas).
CREATE TABLE IF NOT EXISTS strategic_account_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES strategic_accounts(id) ON DELETE CASCADE,
    note TEXT NOT NULL,
    created_by TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_strategic_account_notes_account ON strategic_account_notes(account_id, created_at DESC);

ALTER TABLE strategic_account_notes ENABLE ROW LEVEL SECURITY;

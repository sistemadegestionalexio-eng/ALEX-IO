-- 52_DIALER_SCHEMA.sql
-- 10 septiembre 2026
--
-- Dialer saliente de IA (ventas y cobranzas) -- ver plan "Dialer saliente
-- de IA" en elegant-pondering-babbage.md. Addon de plan superior, mismo
-- patrón que voice_agent_purchased -- Enterprise incluido, resto lo
-- prende el SuperAdmin a mano.

-- Ventas: prueba de consentimiento (formulario) antes de llamar.
ALTER TABLE leads
    ADD COLUMN IF NOT EXISTS call_consent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS consent_source TEXT;

-- Cobranzas: entidad nueva, no existía ningún concepto de deuda en el
-- schema. Import vía CSV, mismo patrón que POST /api/saas/leads/bulk.
CREATE TABLE IF NOT EXISTS collections_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
    debtor_name TEXT,
    phone TEXT NOT NULL,
    amount_due NUMERIC(12,2) NOT NULL,
    currency TEXT DEFAULT 'USD',
    due_date DATE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'contacted', 'committed', 'paid', 'unreachable')),
    committed_amount NUMERIC(12,2),
    committed_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_collections_accounts_tenant ON collections_accounts(tenant_id);
CREATE INDEX IF NOT EXISTS idx_collections_accounts_status ON collections_accounts(tenant_id, status);
ALTER TABLE collections_accounts ENABLE ROW LEVEL SECURITY;

-- Resultado estructurado de cada llamada real -- separado de `messages`
-- (que ya guarda la transcripción completa vía telnyxConversationRelayService.js).
CREATE TABLE IF NOT EXISTS dialer_call_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    campaign_id TEXT,
    script_type TEXT NOT NULL CHECK (script_type IN ('sales', 'collections')),
    phone TEXT NOT NULL,
    lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
    collections_account_id UUID REFERENCES collections_accounts(id) ON DELETE SET NULL,
    call_control_id TEXT,
    outcome JSONB,
    duration_seconds INT,
    transferred_to_human BOOLEAN DEFAULT false,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'initiated', 'answered', 'completed', 'failed', 'no_answer', 'skipped')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dialer_call_log_tenant ON dialer_call_log(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dialer_call_log_campaign ON dialer_call_log(tenant_id, campaign_id);
ALTER TABLE dialer_call_log ENABLE ROW LEVEL SECURITY;

-- Config del tenant: addon, guiones propios por tipo, y número de
-- transferencia a un operador humano real.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS outbound_dialer_purchased BOOLEAN DEFAULT false,
    ADD COLUMN IF NOT EXISTS dialer_sales_prompt TEXT,
    ADD COLUMN IF NOT EXISTS dialer_collections_prompt TEXT,
    ADD COLUMN IF NOT EXISTS dialer_transfer_phone_number TEXT;

-- ============================================================
-- CRM Schema — ALEX IO v5
-- Ejecutar en Supabase Dashboard → SQL Editor
-- ============================================================

-- Tabla principal de leads
CREATE TABLE IF NOT EXISTS leads (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    TEXT NOT NULL,
    instance_id  TEXT,
    remote_jid   TEXT,
    name         TEXT DEFAULT 'Lead Anónimo',
    email        TEXT,
    phone        TEXT,
    temperature  TEXT DEFAULT 'COLD' CHECK (temperature IN ('HOT', 'WARM', 'COLD')),
    score        INTEGER DEFAULT 0 CHECK (score >= 0 AND score <= 100),
    score_grade  TEXT,
    score_signals JSONB DEFAULT '[]',
    stage        TEXT DEFAULT 'new' CHECK (stage IN ('new','qualified','engaged','converted','lost')),
    summary      TEXT,
    tags         TEXT[] DEFAULT '{}',
    assigned_to  TEXT,
    is_lead      BOOLEAN DEFAULT true,
    created_at   TIMESTAMPTZ DEFAULT NOW(),
    updated_at   TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (tenant_id, remote_jid)
);

-- Notas de leads
CREATE TABLE IF NOT EXISTS lead_notes (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_id    UUID REFERENCES leads(id) ON DELETE CASCADE,
    tenant_id  TEXT NOT NULL,
    author_id  TEXT,
    content    TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_leads_tenant_id    ON leads(tenant_id);
CREATE INDEX IF NOT EXISTS idx_leads_temperature  ON leads(temperature);
CREATE INDEX IF NOT EXISTS idx_leads_stage        ON leads(stage);
CREATE INDEX IF NOT EXISTS idx_leads_score        ON leads(score DESC);
CREATE INDEX IF NOT EXISTS idx_lead_notes_lead_id ON lead_notes(lead_id);

-- RLS
ALTER TABLE leads      ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_notes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Tenant isolation on leads"
ON leads FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on lead_notes"
ON lead_notes FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_leads_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER leads_updated_at
BEFORE UPDATE ON leads
FOR EACH ROW EXECUTE FUNCTION update_leads_updated_at();

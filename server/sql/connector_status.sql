-- Tabla para tracking de estado de conectores por tenant
CREATE TABLE IF NOT EXISTS connector_status (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    channel         TEXT NOT NULL,
    -- Valores: whatsapp|meta|telegram|line|kakao|qq|telnyx|webbot|360dialog|manychat
    status          TEXT DEFAULT 'disconnected',
    -- Valores: connected|disconnected|error|pending|not_configured
    last_activity   TIMESTAMPTZ,
    messages_today  INTEGER DEFAULT 0,
    messages_total  INTEGER DEFAULT 0,
    error_message   TEXT,
    config_data     JSONB DEFAULT '{}',
    -- Guarda webhook_url, phone_number (sin tokens sensibles)
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_connector_tenant 
    ON connector_status(tenant_id);
CREATE INDEX IF NOT EXISTS idx_connector_status 
    ON connector_status(status);

ALTER TABLE connector_status ENABLE ROW LEVEL SECURITY;

CREATE POLICY "connector_status_tenant_isolation"
ON connector_status FOR ALL
USING (
    tenant_id = auth.uid()::text 
    OR auth.role() = 'service_role'
);

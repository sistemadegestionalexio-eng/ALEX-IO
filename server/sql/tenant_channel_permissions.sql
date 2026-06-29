-- Tabla para controlar qué canales premium están habilitados para cada tenant
CREATE TABLE IF NOT EXISTS tenant_channel_permissions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    channel         TEXT NOT NULL,
    is_enabled      BOOLEAN DEFAULT false,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_tenant_channel_perms 
    ON tenant_channel_permissions(tenant_id);

ALTER TABLE tenant_channel_permissions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "permissions_tenant_isolation"
ON tenant_channel_permissions FOR ALL
USING (
    tenant_id = auth.uid()::text 
    OR auth.role() = 'service_role'
);

-- ============================================================
-- 12_CONVERSATION_STATES_AND_OPTOUTS.sql
-- Ejecutar en Supabase Dashboard → SQL Editor
-- ============================================================

-- Tabla para persistir el estado de pausa del bot (Handoff humano-bot)
CREATE TABLE IF NOT EXISTS conversation_states (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL,
    instance_id   TEXT NOT NULL,
    remote_jid    TEXT NOT NULL,
    is_bot_paused BOOLEAN NOT NULL DEFAULT false,
    paused_at     TIMESTAMPTZ,
    resumed_at    TIMESTAMPTZ,
    created_at    TIMESTAMPTZ DEFAULT NOW(),
    updated_at    TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, instance_id, remote_jid)
);

-- Tabla para gestionar bajas/desuscripciones (Opt-Out)
CREATE TABLE IF NOT EXISTS opt_outs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL,
    channel     TEXT NOT NULL, -- 'whatsapp', 'telegram', 'sms', 'email', etc.
    user_phone  TEXT NOT NULL, -- Número de teléfono o identificador del usuario
    reason      TEXT DEFAULT 'STOP',
    created_at  TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(tenant_id, channel, user_phone)
);

-- Tabla para registrar y auditar jobs de envío masivo de campañas
CREATE TABLE IF NOT EXISTS campaign_jobs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    campaign_id     TEXT NOT NULL,
    instance_id     TEXT NOT NULL,
    user_phone      TEXT NOT NULL,
    message         TEXT NOT NULL,
    channel         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending', -- 'pending', 'sent', 'failed', 'skipped'
    attempts        INTEGER DEFAULT 0,
    last_attempt_at TIMESTAMPTZ,
    sent_at         TIMESTAMPTZ,
    error_message   TEXT,
    created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- Índices de búsqueda y rendimiento
CREATE INDEX IF NOT EXISTS idx_conv_states_lookup ON conversation_states(tenant_id, instance_id, remote_jid);
CREATE INDEX IF NOT EXISTS idx_opt_outs_lookup ON opt_outs(tenant_id, channel, user_phone);
CREATE INDEX IF NOT EXISTS idx_campaign_jobs_lookup ON campaign_jobs(campaign_id, status);

-- Habilitar Row Level Security (RLS)
ALTER TABLE conversation_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE opt_outs ENFORCE ROW LEVEL SECURITY;
ALTER TABLE campaign_jobs ENFORCE ROW LEVEL SECURITY;

-- Políticas de aislamiento por Tenant
CREATE POLICY "Tenant isolation on conversation_states"
ON conversation_states FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on opt_outs"
ON opt_outs FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

CREATE POLICY "Tenant isolation on campaign_jobs"
ON campaign_jobs FOR ALL
USING (tenant_id = auth.uid()::text OR tenant_id = current_setting('request.jwt.claims', true)::json->>'tenantId');

-- Triggers para actualizar updated_at en conversation_states
CREATE OR REPLACE FUNCTION update_conv_states_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER conv_states_updated_at
BEFORE UPDATE ON conversation_states
FOR EACH ROW EXECUTE FUNCTION update_conv_states_updated_at();

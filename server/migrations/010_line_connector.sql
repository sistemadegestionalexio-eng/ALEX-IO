-- Columnas en tabla bots para LINE
ALTER TABLE public.bots
    ADD COLUMN IF NOT EXISTS line_channel_access_token TEXT;
-- ⚠️ SENSIBLE — ya tiene REVOKE SELECT aplicado de sesiones anteriores

ALTER TABLE public.bots
    ADD COLUMN IF NOT EXISTS line_channel_secret TEXT;
-- ⚠️ SENSIBLE — necesario para verificar firma HMAC

ALTER TABLE public.bots
    ADD COLUMN IF NOT EXISTS line_channel_id TEXT;
-- El Channel ID (no sensible) — para mostrar en el dashboard

ALTER TABLE public.bots
    ADD COLUMN IF NOT EXISTS line_webhook_registered BOOLEAN DEFAULT false;

-- Sesiones de LINE por usuario
CREATE TABLE IF NOT EXISTS line_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    bot_id          TEXT NOT NULL,
    user_id         TEXT NOT NULL,      -- userId de LINE (Uxxxxxxxxxx)
    display_name    TEXT,               -- nombre del usuario en LINE
    picture_url     TEXT,               -- foto de perfil
    language        TEXT,               -- idioma configurado en LINE
    message_count   INTEGER DEFAULT 0,
    last_message_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(bot_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_line_sessions_tenant
    ON line_sessions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_line_sessions_bot
    ON line_sessions(bot_id, user_id);

ALTER TABLE line_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "line_sessions_tenant_isolation"
ON line_sessions FOR ALL
USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');

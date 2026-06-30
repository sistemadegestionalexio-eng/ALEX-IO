-- Verificar y agregar columnas faltantes en bots
ALTER TABLE public.bots 
    ADD COLUMN IF NOT EXISTS telegram_bot_token TEXT;

ALTER TABLE public.bots 
    ADD COLUMN IF NOT EXISTS telegram_bot_username TEXT;

ALTER TABLE public.bots 
    ADD COLUMN IF NOT EXISTS telegram_webhook_registered BOOLEAN DEFAULT false;

ALTER TABLE public.bots
    ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT;

-- Tabla de conversaciones de Telegram por tenant
CREATE TABLE IF NOT EXISTS telegram_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       TEXT NOT NULL,
    bot_id          TEXT NOT NULL,
    chat_id         TEXT NOT NULL,       -- ID del chat de Telegram
    chat_type       TEXT DEFAULT 'private', -- private|group|supergroup|channel
    username        TEXT,                -- @username del usuario si tiene
    first_name      TEXT,
    last_name       TEXT,
    language_code   TEXT,                -- idioma del usuario según Telegram
    message_count   INTEGER DEFAULT 0,
    last_message_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(bot_id, chat_id)
);

CREATE INDEX IF NOT EXISTS idx_tg_sessions_tenant 
    ON telegram_sessions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tg_sessions_bot 
    ON telegram_sessions(bot_id, chat_id);

ALTER TABLE telegram_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tg_sessions_tenant_isolation"
ON telegram_sessions FOR ALL
USING (tenant_id = auth.uid()::text OR auth.role() = 'service_role');

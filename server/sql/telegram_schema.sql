-- sql/telegram_schema.sql
ALTER TABLE bots ADD COLUMN IF NOT EXISTS telegram_bot_token TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS telegram_webhook_url TEXT;

-- sql/line_schema.sql
ALTER TABLE bots ADD COLUMN IF NOT EXISTS line_channel_access_token TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS line_channel_secret TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS line_channel_id TEXT;

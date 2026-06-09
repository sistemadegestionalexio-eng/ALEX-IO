-- sql/kakao_schema.sql
ALTER TABLE bots ADD COLUMN IF NOT EXISTS kakao_channel_id TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS kakao_admin_key TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS kakao_skill_id TEXT;

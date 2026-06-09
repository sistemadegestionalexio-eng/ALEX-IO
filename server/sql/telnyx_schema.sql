-- sql/telnyx_schema.sql
ALTER TABLE bots ADD COLUMN IF NOT EXISTS telnyx_api_key TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS telnyx_phone_number TEXT;
ALTER TABLE bots ADD COLUMN IF NOT EXISTS telnyx_messaging_profile_id TEXT;

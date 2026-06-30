ALTER TABLE meta_accounts 
    ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;

ALTER TABLE meta_accounts 
    ADD COLUMN IF NOT EXISTS last_refreshed_at TIMESTAMPTZ;

-- Status debe incluir el nuevo estado 'needs_reauth'
ALTER TABLE meta_accounts DROP CONSTRAINT IF EXISTS meta_accounts_status_check;
ALTER TABLE meta_accounts ADD CONSTRAINT meta_accounts_status_check 
CHECK (status IN ('active', 'revoked', 'needs_reauth', 'pending'));

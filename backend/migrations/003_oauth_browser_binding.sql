-- Bind OAuth attempts and exchange codes to the browser that started them.
-- Rows created before this migration have empty values and are rejected.
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS browser_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS challenge TEXT NOT NULL DEFAULT '';
ALTER TABLE auth_exchange_codes ADD COLUMN IF NOT EXISTS challenge TEXT NOT NULL DEFAULT '';

-- 002_auth_exchange_codes.sql
-- Short-lived single-use codes used to exchange an OAuth redirect for a session
-- token on cross-origin deployments where browsers block third-party cookies
-- (e.g. Safari/iOS, Brave, Firefox ETP, Chrome Incognito on *.onrender.com).

CREATE TABLE IF NOT EXISTS auth_exchange_codes (
    code_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    return_to TEXT NOT NULL DEFAULT '/',
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_exchange_codes_expires_at ON auth_exchange_codes(expires_at);

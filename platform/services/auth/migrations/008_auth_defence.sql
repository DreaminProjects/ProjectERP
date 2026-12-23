-- Auth defence: per-account + per-IP token buckets, exponential backoff and
-- Turnstile step-up state, plus an auth audit log. See docs/AUTH-DEFENCE.md.
-- Idempotent: safe to run on a database where these objects already exist.

CREATE TABLE IF NOT EXISTS auth_defence_buckets (
  scope TEXT NOT NULL CHECK (scope IN ('account', 'ip')),
  -- SHA-256 of the normalized account identifier or IP; never a raw email/IP.
  key_hash BYTEA NOT NULL CHECK (octet_length(key_hash) = 32),
  tokens DOUBLE PRECISION NOT NULL CHECK (tokens >= 0),
  updated_at TIMESTAMPTZ NOT NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  next_allowed_at TIMESTAMPTZ,
  last_failure_at TIMESTAMPTZ,
  PRIMARY KEY (scope, key_hash)
);

CREATE INDEX IF NOT EXISTS auth_defence_buckets_updated_idx
  ON auth_defence_buckets (updated_at);

CREATE TABLE IF NOT EXISTS auth_audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'login_succeeded',
    'login_failed',
    'login_throttled',
    'captcha_required',
    'captcha_failed'
  )),
  scope TEXT NOT NULL CHECK (scope IN ('login', 'admin-login')),
  account_key_hash BYTEA NOT NULL CHECK (octet_length(account_key_hash) = 32),
  masked_email TEXT NOT NULL,
  ip TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_audit_log_created_idx
  ON auth_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS auth_audit_log_account_idx
  ON auth_audit_log (account_key_hash, created_at DESC);

-- The old 30-minute hard lockout is replaced by bounded exponential backoff
-- (max 60s) in auth_defence_buckets; clear any lock still in force so no
-- account stays locked out after deploy.
UPDATE users SET locked_until = NULL, failed_login_attempts = 0
WHERE locked_until IS NOT NULL OR failed_login_attempts <> 0;

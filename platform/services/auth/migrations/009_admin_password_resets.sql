-- Platform-admin password reset tokens (hashed, single-use, short-lived).
CREATE TABLE IF NOT EXISTS platform_admin_password_resets (
  id UUID PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES platform_admins(id),
  token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_admin_password_resets_admin_idx
  ON platform_admin_password_resets (admin_id);

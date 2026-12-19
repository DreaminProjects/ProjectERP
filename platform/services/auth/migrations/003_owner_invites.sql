ALTER TABLE users
  ADD COLUMN email_verified_at TIMESTAMPTZ;

CREATE TABLE owner_invites (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  user_id UUID NOT NULL,
  token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_by UUID NOT NULL REFERENCES platform_admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  FOREIGN KEY (user_id, tenant_id) REFERENCES users (id, tenant_id)
);

CREATE INDEX owner_invites_user_expiry_idx ON owner_invites (user_id, expires_at DESC);

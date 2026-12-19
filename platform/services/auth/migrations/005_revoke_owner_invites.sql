ALTER TABLE owner_invites
  ADD COLUMN revoked_at TIMESTAMPTZ;

CREATE INDEX owner_invites_active_tenant_idx
  ON owner_invites (tenant_id, created_at DESC)
  WHERE used_at IS NULL AND revoked_at IS NULL;

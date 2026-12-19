ALTER TABLE account_parties
  ADD COLUMN email TEXT NOT NULL DEFAULT '' CHECK (
    length(email) <= 254 AND (email = '' OR email ~* '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
  );

CREATE INDEX account_parties_tenant_email_idx
  ON account_parties (tenant_id, lower(email))
  WHERE email <> '';

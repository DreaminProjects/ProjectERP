-- VAT invoice buyer PAN + delivery address for custom orders/advance sales.
ALTER TABLE account_parties
  ADD COLUMN IF NOT EXISTS pan TEXT NOT NULL DEFAULT '' CHECK (pan = '' OR pan ~ '^[0-9]{9}$'),
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '' CHECK (length(address) <= 300);
CREATE INDEX IF NOT EXISTS account_parties_tenant_type_phone_idx
  ON account_parties (tenant_id, party_type, lower(name), phone) WHERE active = true;

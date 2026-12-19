CREATE TABLE account_settlements (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  party_id UUID NOT NULL,
  transaction_id UUID NOT NULL,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('purchase', 'sale')),
  amount_npr NUMERIC(12, 2) NOT NULL CHECK (amount_npr > 0),
  payment_date DATE NOT NULL,
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, party_id) REFERENCES account_parties (tenant_id, id),
  FOREIGN KEY (tenant_id, transaction_id) REFERENCES inventory_transactions (tenant_id, id)
);

CREATE INDEX account_settlements_tenant_date_idx
  ON account_settlements (tenant_id, payment_date DESC);

CREATE TABLE cashbook_manual_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  category TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 80),
  amount_npr NUMERIC(12, 2) NOT NULL CHECK (amount_npr > 0),
  entry_date DATE NOT NULL,
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX cashbook_manual_tenant_date_idx
  ON cashbook_manual_entries (tenant_id, entry_date DESC);

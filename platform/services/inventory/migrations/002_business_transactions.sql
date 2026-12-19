CREATE TABLE account_parties (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  party_type TEXT NOT NULL CHECK (party_type IN ('supplier', 'customer')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  balance_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (balance_npr >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE INDEX account_parties_tenant_type_name_idx
  ON account_parties (tenant_id, party_type, active, lower(name));

CREATE TABLE inventory_transactions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  party_id UUID NOT NULL,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('purchase', 'sale')),
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  warehouse_code TEXT NOT NULL CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  total_npr NUMERIC(12, 2) NOT NULL CHECK (total_npr >= 0),
  paid_npr NUMERIC(12, 2) NOT NULL CHECK (paid_npr >= 0 AND paid_npr <= total_npr),
  balance_npr NUMERIC(12, 2) NOT NULL CHECK (balance_npr = total_npr - paid_npr),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, party_id) REFERENCES account_parties (tenant_id, id)
);

CREATE INDEX inventory_transactions_tenant_type_time_idx
  ON inventory_transactions (tenant_id, transaction_type, created_at DESC);

CREATE TABLE inventory_transaction_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  transaction_id UUID NOT NULL,
  product_id UUID NOT NULL,
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  unit_price_npr NUMERIC(12, 2) NOT NULL CHECK (unit_price_npr >= 0),
  base_quantity NUMERIC(18, 4) NOT NULL CHECK (base_quantity > 0),
  base_unit_cost_npr NUMERIC(18, 6) NOT NULL CHECK (base_unit_cost_npr >= 0),
  line_total_npr NUMERIC(12, 2) NOT NULL CHECK (line_total_npr >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, transaction_id)
    REFERENCES inventory_transactions (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX inventory_transaction_lines_tenant_product_idx
  ON inventory_transaction_lines (tenant_id, product_id);

CREATE TABLE business_parties (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  party_type TEXT NOT NULL CHECK (party_type IN ('supplier', 'customer')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE INDEX business_parties_tenant_type_name_idx
  ON business_parties (tenant_id, party_type, name);

CREATE TABLE business_documents (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('purchase', 'sale')),
  party_id UUID NOT NULL,
  reference TEXT NOT NULL CHECK (length(reference) <= 120),
  warehouse_code TEXT NOT NULL CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  total_npr NUMERIC(18, 2) NOT NULL CHECK (total_npr > 0),
  paid_npr NUMERIC(18, 2) NOT NULL CHECK (paid_npr >= 0 AND paid_npr <= total_npr),
  idempotency_key UUID NOT NULL,
  user_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, party_id) REFERENCES business_parties (tenant_id, id)
);

CREATE INDEX business_documents_tenant_type_time_idx
  ON business_documents (tenant_id, document_type, created_at DESC);

CREATE TABLE business_document_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  document_id UUID NOT NULL,
  product_id UUID NOT NULL,
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  unit_price_npr NUMERIC(18, 2) NOT NULL CHECK (unit_price_npr > 0),
  line_total_npr NUMERIC(18, 2) NOT NULL CHECK (line_total_npr > 0),
  FOREIGN KEY (tenant_id, document_id) REFERENCES business_documents (tenant_id, id)
);

CREATE INDEX business_document_lines_tenant_document_idx
  ON business_document_lines (tenant_id, document_id);

CREATE TABLE party_account_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  party_id UUID NOT NULL,
  document_id UUID NOT NULL,
  amount_npr NUMERIC(18, 2) NOT NULL CHECK (amount_npr >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, document_id),
  FOREIGN KEY (tenant_id, party_id) REFERENCES business_parties (tenant_id, id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES business_documents (tenant_id, id)
);

CREATE INDEX party_account_entries_tenant_party_idx
  ON party_account_entries (tenant_id, party_id);

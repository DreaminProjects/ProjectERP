-- Phase 2: Unified End-to-End ERP Document Lifecycle & Warehouse Transfers

CREATE TABLE IF NOT EXISTS erp_document_sequences (
  tenant_id UUID NOT NULL,
  doc_type TEXT NOT NULL CHECK (
    doc_type IN ('quotation', 'sales_order', 'delivery_challan', 'purchase_order', 'sales_return', 'purchase_return', 'transfer')
  ),
  year INTEGER NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  last_number INTEGER NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  PRIMARY KEY (tenant_id, doc_type, year)
);

CREATE TABLE IF NOT EXISTS erp_documents (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  doc_type TEXT NOT NULL CHECK (
    doc_type IN ('quotation', 'sales_order', 'delivery_challan', 'purchase_order', 'sales_return', 'purchase_return')
  ),
  doc_number TEXT NOT NULL CHECK (length(trim(doc_number)) BETWEEN 3 AND 40),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'sent', 'approved', 'in_transit', 'completed', 'cancelled')
  ),
  party_id UUID REFERENCES account_parties (id) ON DELETE RESTRICT,
  party_name_snapshot TEXT NOT NULL DEFAULT '' CHECK (length(party_name_snapshot) <= 160),
  warehouse_code TEXT NOT NULL DEFAULT 'MAIN' CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  external_reference TEXT NOT NULL DEFAULT '' CHECK (length(external_reference) <= 120),
  source_document_id UUID REFERENCES erp_documents (id) ON DELETE SET NULL,
  vat_enabled BOOLEAN NOT NULL DEFAULT false,
  subtotal_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (subtotal_npr >= 0),
  discount_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (discount_npr >= 0),
  vat_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (vat_npr >= 0),
  total_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_npr >= 0),
  due_date DATE,
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, doc_number)
);

CREATE INDEX IF NOT EXISTS erp_documents_tenant_type_idx
  ON erp_documents (tenant_id, doc_type, created_at DESC);

CREATE INDEX IF NOT EXISTS erp_documents_tenant_status_idx
  ON erp_documents (tenant_id, status);

CREATE TABLE IF NOT EXISTS erp_document_lines (
  id UUID PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES erp_documents (id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL,
  line_order INTEGER NOT NULL DEFAULT 0,
  product_id UUID,
  sku_snapshot TEXT NOT NULL DEFAULT '' CHECK (length(sku_snapshot) <= 64),
  product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) BETWEEN 1 AND 160),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  unit_price_npr NUMERIC(18, 2) NOT NULL CHECK (unit_price_npr >= 0),
  discount_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (discount_npr >= 0),
  line_total_npr NUMERIC(18, 2) NOT NULL CHECK (line_total_npr >= 0)
);

CREATE INDEX IF NOT EXISTS erp_document_lines_doc_idx
  ON erp_document_lines (document_id, line_order);

CREATE TABLE IF NOT EXISTS warehouse_transfers (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  transfer_number TEXT NOT NULL CHECK (length(trim(transfer_number)) BETWEEN 3 AND 40),
  from_warehouse TEXT NOT NULL CHECK (length(trim(from_warehouse)) BETWEEN 1 AND 40),
  to_warehouse TEXT NOT NULL CHECK (length(trim(to_warehouse)) BETWEEN 1 AND 40),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('in_transit', 'completed', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (upper(trim(from_warehouse)) <> upper(trim(to_warehouse))),
  UNIQUE (tenant_id, transfer_number),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS warehouse_transfers_tenant_idx
  ON warehouse_transfers (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS warehouse_transfer_lines (
  id UUID PRIMARY KEY,
  transfer_id UUID NOT NULL REFERENCES warehouse_transfers (id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  product_name_snapshot TEXT NOT NULL CHECK (length(trim(product_name_snapshot)) BETWEEN 1 AND 160),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  unit_cost_npr NUMERIC(18, 6) NOT NULL CHECK (unit_cost_npr >= 0)
);

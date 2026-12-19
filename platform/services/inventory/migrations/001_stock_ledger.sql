CREATE TABLE stock_balances (
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  warehouse_code TEXT NOT NULL CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  quantity NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  inventory_value_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (inventory_value_npr >= 0),
  average_unit_cost_npr NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (average_unit_cost_npr >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, product_id, warehouse_code)
);

CREATE TABLE stock_movements (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  user_id UUID NOT NULL,
  warehouse_code TEXT NOT NULL CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('opening', 'purchase', 'sale', 'adjustment_in', 'adjustment_out')
  ),
  quantity_delta NUMERIC(18, 4) NOT NULL CHECK (quantity_delta <> 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  unit_cost_npr NUMERIC(18, 6) NOT NULL CHECK (unit_cost_npr >= 0),
  source_reference TEXT NOT NULL DEFAULT '' CHECK (length(source_reference) <= 120),
  idempotency_key UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX stock_movements_tenant_product_time_idx
  ON stock_movements (tenant_id, product_id, created_at DESC);

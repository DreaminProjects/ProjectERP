ALTER TABLE stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;

ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN (
    'opening',
    'purchase',
    'sale',
    'adjustment_in',
    'adjustment_out',
    'production_issue',
    'production_receipt'
  ));

CREATE TABLE production_orders (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  order_number TEXT NOT NULL CHECK (length(trim(order_number)) BETWEEN 1 AND 40),
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  output_product_id UUID NOT NULL,
  warehouse_code TEXT NOT NULL CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  planned_quantity NUMERIC(18, 4) NOT NULL CHECK (planned_quantity > 0),
  produced_quantity NUMERIC(18, 4) CHECK (produced_quantity IS NULL OR produced_quantity > 0),
  material_cost_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (material_cost_npr >= 0),
  labor_cost_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (labor_cost_npr >= 0),
  equipment_cost_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (equipment_cost_npr >= 0),
  total_cost_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (total_cost_npr >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  idempotency_key UUID NOT NULL,
  completion_idempotency_key UUID,
  completion_payload_hash TEXT CHECK (
    completion_payload_hash IS NULL OR completion_payload_hash ~ '^[0-9a-f]{64}$'
  ),
  created_by UUID NOT NULL,
  completed_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, order_number),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, completion_idempotency_key),
  CHECK (
    (status = 'draft' AND produced_quantity IS NULL AND completion_idempotency_key IS NULL
      AND completion_payload_hash IS NULL AND completed_by IS NULL AND completed_at IS NULL)
    OR
    (status = 'completed' AND produced_quantity IS NOT NULL AND completion_idempotency_key IS NOT NULL
      AND completion_payload_hash IS NOT NULL AND completed_by IS NOT NULL AND completed_at IS NOT NULL)
  )
);

CREATE INDEX production_orders_tenant_status_time_idx
  ON production_orders (tenant_id, status, created_at DESC);

CREATE TABLE production_order_materials (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  production_order_id UUID NOT NULL,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL CHECK (length(trim(product_name)) BETWEEN 1 AND 180),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_cost_npr NUMERIC(18, 6) NOT NULL CHECK (unit_cost_npr >= 0),
  cost_npr NUMERIC(18, 2) NOT NULL CHECK (cost_npr >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, production_order_id)
    REFERENCES production_orders (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX production_order_materials_tenant_order_idx
  ON production_order_materials (tenant_id, production_order_id);

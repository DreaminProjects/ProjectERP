CREATE TABLE custom_orders (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  party_id UUID NOT NULL,
  order_number TEXT NOT NULL CHECK (length(trim(order_number)) BETWEEN 1 AND 64),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 180),
  item_category TEXT NOT NULL CHECK (
    item_category IN ('wardrobe', 'bed', 'dining_table', 'sofa', 'desk', 'door', 'cabinet', 'other')
  ),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  length_ft NUMERIC(8, 2) CHECK (length_ft IS NULL OR length_ft > 0),
  width_ft NUMERIC(8, 2) CHECK (width_ft IS NULL OR width_ft > 0),
  height_ft NUMERIC(8, 2) CHECK (height_ft IS NULL OR height_ft > 0),
  material_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  specifications TEXT NOT NULL DEFAULT '' CHECK (length(specifications) <= 1000),
  assigned_to TEXT NOT NULL DEFAULT '' CHECK (length(assigned_to) <= 160),
  status TEXT NOT NULL DEFAULT 'quoted' CHECK (
    status IN ('quoted', 'confirmed', 'in_production', 'finishing', 'ready', 'delivered', 'cancelled')
  ),
  warehouse_code TEXT NOT NULL DEFAULT 'MAIN' CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  quoted_price_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (quoted_price_npr >= 0),
  deposit_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (deposit_npr >= 0 AND deposit_npr <= quoted_price_npr),
  estimated_material_cost_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (estimated_material_cost_npr >= 0),
  due_date DATE,
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, party_id) REFERENCES account_parties (tenant_id, id)
);

CREATE INDEX custom_orders_tenant_status_idx
  ON custom_orders (tenant_id, status, created_at DESC);

CREATE TABLE custom_order_materials (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  order_id UUID NOT NULL,
  material_type TEXT NOT NULL CHECK (
    material_type IN (
      'solid_wood',
      'plywood_board',
      'laminate_veneer',
      'fabric_foam',
      'hardware',
      'polish_adhesive',
      'glass_stone',
      'other'
    )
  ),
  product_id UUID,
  material_name TEXT NOT NULL CHECK (length(trim(material_name)) BETWEEN 1 AND 160),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  required_quantity NUMERIC(18, 4) NOT NULL CHECK (required_quantity > 0),
  issued_quantity NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (issued_quantity >= 0),
  estimated_unit_cost_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (estimated_unit_cost_npr >= 0),
  predicted BOOLEAN NOT NULL DEFAULT false,
  prediction_note TEXT NOT NULL DEFAULT '' CHECK (length(prediction_note) <= 240),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, order_id) REFERENCES custom_orders (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX custom_order_materials_tenant_order_idx
  ON custom_order_materials (tenant_id, order_id);

CREATE TABLE repair_orders (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  job_number TEXT NOT NULL CHECK (length(trim(job_number)) BETWEEN 1 AND 64),
  party_id UUID,
  product_id UUID,
  item_name TEXT NOT NULL CHECK (length(trim(item_name)) BETWEEN 1 AND 180),
  issue_description TEXT NOT NULL CHECK (length(trim(issue_description)) BETWEEN 1 AND 1000),
  repair_type TEXT NOT NULL DEFAULT 'customer_repair' CHECK (
    repair_type IN ('customer_repair', 'warranty_repair', 'showroom_refurbish', 'site_adjustment')
  ),
  status TEXT NOT NULL DEFAULT 'received' CHECK (
    status IN ('received', 'diagnosing', 'in_repair', 'completed', 'delivered', 'cancelled')
  ),
  assigned_to TEXT NOT NULL DEFAULT '' CHECK (length(assigned_to) <= 160),
  warehouse_code TEXT NOT NULL DEFAULT 'MAIN' CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  labor_charge_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (labor_charge_npr >= 0),
  parts_charge_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (parts_charge_npr >= 0),
  total_charge_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_charge_npr >= 0),
  paid_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_npr >= 0 AND paid_npr <= total_charge_npr),
  due_date DATE,
  resolution_notes TEXT NOT NULL DEFAULT '' CHECK (length(resolution_notes) <= 1000),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, party_id) REFERENCES account_parties (tenant_id, id)
);

CREATE INDEX repair_orders_tenant_status_idx
  ON repair_orders (tenant_id, status, created_at DESC);

CREATE TABLE repair_order_parts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  repair_id UUID NOT NULL,
  product_id UUID,
  part_name TEXT NOT NULL CHECK (length(trim(part_name)) BETWEEN 1 AND 160),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  unit_cost_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost_npr >= 0),
  issued_from_stock BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, repair_id) REFERENCES repair_orders (tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX repair_order_parts_tenant_repair_idx
  ON repair_order_parts (tenant_id, repair_id);

CREATE TABLE stock_adjustment_logs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  movement_id UUID NOT NULL,
  product_id UUID NOT NULL,
  party_id UUID,
  transaction_id UUID,
  adjustment_reason TEXT NOT NULL CHECK (
    adjustment_reason IN (
      'damage_breakage',
      'customer_return',
      'supplier_return',
      'audit_gain',
      'audit_loss',
      'workshop_scrap',
      'repair_consumption'
    )
  ),
  warehouse_code TEXT NOT NULL CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  quantity_delta NUMERIC(18, 4) NOT NULL CHECK (quantity_delta <> 0),
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  cost_impact_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cost_impact_npr >= 0),
  settlement_amount_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (settlement_amount_npr >= 0),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, party_id) REFERENCES account_parties (tenant_id, id),
  FOREIGN KEY (tenant_id, transaction_id) REFERENCES inventory_transactions (tenant_id, id)
);

CREATE INDEX stock_adjustment_logs_tenant_time_idx
  ON stock_adjustment_logs (tenant_id, created_at DESC);

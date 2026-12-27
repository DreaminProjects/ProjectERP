-- Equipment asset register (Krishna 2026-12-28): machines/tools tracked
-- separately from inventory stock, with simple straight-line depreciation.
CREATE TABLE equipment_assets (
  tenant_id UUID NOT NULL,
  id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  location TEXT NOT NULL DEFAULT '' CHECK (length(location) <= 160),
  purchase_date DATE,
  purchase_cost_npr NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (purchase_cost_npr >= 0),
  condition TEXT NOT NULL DEFAULT 'good' CHECK (condition IN ('new','good','needs_repair','broken')),
  maintenance_note TEXT NOT NULL DEFAULT '' CHECK (length(maintenance_note) <= 500),
  useful_life_years INTEGER NOT NULL DEFAULT 10 CHECK (useful_life_years BETWEEN 1 AND 50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);

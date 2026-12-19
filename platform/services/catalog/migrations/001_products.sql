CREATE TABLE products (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  business_type TEXT NOT NULL CHECK (business_type IN ('furniture', 'tiles_marble', 'hardware')),
  sku TEXT NOT NULL CHECK (length(trim(sku)) BETWEEN 1 AND 64),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  category TEXT NOT NULL DEFAULT '' CHECK (length(category) <= 100),
  base_unit_code TEXT NOT NULL CHECK (base_unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  sale_price_npr NUMERIC(12, 2) NOT NULL CHECK (sale_price_npr >= 0),
  expected_cost_npr NUMERIC(12, 2) NOT NULL CHECK (expected_cost_npr >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX products_tenant_sku_lower_idx ON products (tenant_id, lower(sku));
CREATE INDEX products_tenant_active_name_idx ON products (tenant_id, active, lower(name));

CREATE TABLE product_unit_conversions (
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  unit_code TEXT NOT NULL CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  to_base_factor NUMERIC(18, 6) NOT NULL CHECK (to_base_factor > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, product_id, unit_code),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE
);

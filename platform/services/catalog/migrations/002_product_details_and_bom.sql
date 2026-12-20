ALTER TABLE products
  ADD COLUMN description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  ADD COLUMN image_key TEXT;

CREATE TABLE product_components (
  tenant_id UUID NOT NULL,
  product_id UUID NOT NULL,
  component_product_id UUID NOT NULL,
  quantity NUMERIC(18, 6) NOT NULL CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, product_id, component_product_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, component_product_id) REFERENCES products (tenant_id, id) ON DELETE RESTRICT,
  CHECK (product_id <> component_product_id)
);

CREATE INDEX product_components_tenant_component_idx
  ON product_components (tenant_id, component_product_id);

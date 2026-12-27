-- Materials can be typed freehand (not only catalog products) and their
-- quantity may be unknown for imported/homemade products (Krishna 2026-12-27).
ALTER TABLE product_components DROP CONSTRAINT product_components_pkey;
ALTER TABLE product_components
  ADD COLUMN id BIGSERIAL PRIMARY KEY,
  ADD COLUMN material_name TEXT CHECK (material_name IS NULL OR length(trim(material_name)) BETWEEN 1 AND 160),
  ALTER COLUMN component_product_id DROP NOT NULL,
  ALTER COLUMN quantity DROP NOT NULL;
ALTER TABLE product_components
  DROP CONSTRAINT product_components_quantity_check,
  ADD CONSTRAINT product_components_quantity_check CHECK (quantity IS NULL OR quantity > 0),
  ADD CONSTRAINT product_components_source_check CHECK (component_product_id IS NOT NULL OR material_name IS NOT NULL);
CREATE UNIQUE INDEX product_components_catalog_unique
  ON product_components (tenant_id, product_id, component_product_id)
  WHERE component_product_id IS NOT NULL;
CREATE UNIQUE INDEX product_components_free_text_unique
  ON product_components (tenant_id, product_id, lower(material_name))
  WHERE material_name IS NOT NULL;

-- Consumable merged into raw material (Krishna 2026-12-28).
UPDATE products SET product_type = 'raw_material' WHERE product_type = 'consumable';
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_product_type_check;
ALTER TABLE products
  ADD CONSTRAINT products_product_type_check
  CHECK (product_type IN ('finished_good', 'raw_material'));

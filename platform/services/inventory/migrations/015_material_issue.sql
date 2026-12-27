-- Material issue (Krishna 2026-12-28): plywood etc. issued to a finished
-- product/custom order, quantity known or unknown. Negative adjustment
-- stays for damage/loss/count only.
ALTER TABLE stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check,
  ADD CONSTRAINT stock_movements_movement_type_check CHECK (movement_type IN (
    'opening','purchase','sale','adjustment_in','adjustment_out',
    'production_issue','production_receipt','material_issue')),
  ADD COLUMN linked_product_id UUID,
  ADD COLUMN linked_label TEXT NOT NULL DEFAULT '' CHECK (length(linked_label) <= 160),
  ADD COLUMN quantity_unknown BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_quantity_delta_check;
ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_quantity_delta_check
  CHECK (quantity_delta <> 0 OR (movement_type = 'material_issue' AND quantity_unknown));

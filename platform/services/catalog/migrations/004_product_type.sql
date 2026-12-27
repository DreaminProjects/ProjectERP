-- Non-selling tracking (Krishna 2026-12-28): finished goods are sellable;
-- raw materials/consumables are bought and consumed, never sold.
ALTER TABLE products
  ADD COLUMN product_type TEXT NOT NULL DEFAULT 'finished_good'
  CHECK (product_type IN ('finished_good', 'raw_material', 'consumable'));

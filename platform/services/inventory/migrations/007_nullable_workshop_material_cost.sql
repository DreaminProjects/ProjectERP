ALTER TABLE custom_order_materials
  ALTER COLUMN estimated_unit_cost_npr DROP NOT NULL,
  ALTER COLUMN estimated_unit_cost_npr DROP DEFAULT;

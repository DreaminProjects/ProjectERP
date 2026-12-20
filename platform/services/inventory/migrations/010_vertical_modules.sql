-- Phase 3: Vertical-Specific Deep Modules
-- Covers Tiles/Marble/Sanitary (shade/batch/slab lots, breakage) & Hardware (PDC cheque register)

CREATE TABLE IF NOT EXISTS material_lots (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  product_id UUID,
  product_name TEXT NOT NULL CHECK (length(trim(product_name)) BETWEEN 1 AND 160),
  lot_type TEXT NOT NULL DEFAULT 'tile_shade' CHECK (lot_type IN ('tile_shade', 'marble_slab', 'sanitary_batch')),
  shade_code TEXT NOT NULL DEFAULT '' CHECK (length(shade_code) <= 40),
  batch_code TEXT NOT NULL DEFAULT '' CHECK (length(batch_code) <= 60),
  dimensions TEXT NOT NULL DEFAULT '' CHECK (length(dimensions) <= 60),
  warehouse_code TEXT NOT NULL DEFAULT 'MAIN' CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  quantity_available NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
  unit_code TEXT NOT NULL DEFAULT 'box' CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS material_lots_tenant_idx
  ON material_lots (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS breakage_logs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  lot_id UUID REFERENCES material_lots (id) ON DELETE SET NULL,
  product_name TEXT NOT NULL CHECK (length(trim(product_name)) BETWEEN 1 AND 160),
  quantity NUMERIC(18, 4) NOT NULL CHECK (quantity > 0),
  unit_code TEXT NOT NULL DEFAULT 'piece' CHECK (unit_code ~ '^[a-zA-Z][a-zA-Z0-9._-]{0,15}$'),
  reason TEXT NOT NULL CHECK (reason IN ('transit', 'unloading', 'cutting', 'showroom', 'installation', 'other')),
  estimated_loss_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (estimated_loss_npr >= 0),
  warehouse_code TEXT NOT NULL DEFAULT 'MAIN' CHECK (length(trim(warehouse_code)) BETWEEN 1 AND 40),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS breakage_logs_tenant_idx
  ON breakage_logs (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cheque_register (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('received', 'issued')),
  party_name TEXT NOT NULL CHECK (length(trim(party_name)) BETWEEN 1 AND 160),
  site_name TEXT NOT NULL DEFAULT '' CHECK (length(site_name) <= 120),
  bank_name TEXT NOT NULL CHECK (length(trim(bank_name)) BETWEEN 1 AND 120),
  cheque_number TEXT NOT NULL CHECK (length(trim(cheque_number)) BETWEEN 1 AND 60),
  cheque_date DATE NOT NULL,
  amount_npr NUMERIC(18, 2) NOT NULL CHECK (amount_npr > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'deposited', 'cleared', 'bounced')),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cheque_register_tenant_idx
  ON cheque_register (tenant_id, cheque_date ASC);

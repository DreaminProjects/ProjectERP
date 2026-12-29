-- Initial payment method on sale/purchase receipts (Paid Now).
ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
DO $$ BEGIN
  ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_payment_method_check
    CHECK (payment_method IN ('cash','bank','esewa','khalti','cheque','other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

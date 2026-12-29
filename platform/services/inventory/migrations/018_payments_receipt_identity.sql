-- Segmented Payments + real business receipts.
-- Receipt numbers are sequential per tenant and document kind. They are
-- system-generated on save, never random and never a registration number.
CREATE TABLE IF NOT EXISTS receipt_sequences (
  tenant_id UUID NOT NULL,
  kind TEXT NOT NULL,
  next_no BIGINT NOT NULL DEFAULT 1 CHECK (next_no > 0),
  PRIMARY KEY (tenant_id, kind)
);

ALTER TABLE inventory_transactions ADD COLUMN IF NOT EXISTS receipt_no BIGINT;
ALTER TABLE account_settlements ADD COLUMN IF NOT EXISTS receipt_no BIGINT;
ALTER TABLE account_settlements ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS receipt_no BIGINT;
ALTER TABLE payroll_payments ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE hr_reimbursements ADD COLUMN IF NOT EXISTS receipt_no BIGINT;
ALTER TABLE hr_reimbursements ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE hr_reimbursements ADD COLUMN IF NOT EXISTS payment_reference TEXT NOT NULL DEFAULT '';

DO $$ BEGIN
  ALTER TABLE account_settlements ADD CONSTRAINT account_settlements_method_check
    CHECK (payment_method IN ('cash','bank','esewa','khalti','cheque','other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payroll_payments ADD CONSTRAINT payroll_payments_method_check
    CHECK (payment_method IN ('cash','bank','esewa','khalti','cheque','other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE hr_reimbursements ADD CONSTRAINT hr_reimbursements_method_check
    CHECK (payment_method IN ('cash','bank','esewa','khalti','cheque','other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Backfill existing documents in creation order.
WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY tenant_id, transaction_type ORDER BY created_at, id) AS n
  FROM inventory_transactions WHERE receipt_no IS NULL
)
UPDATE inventory_transactions t SET receipt_no = numbered.n
FROM numbered WHERE t.id = numbered.id;

WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY tenant_id, transaction_type ORDER BY payment_date, created_at, id) AS n
  FROM account_settlements WHERE receipt_no IS NULL
)
UPDATE account_settlements s SET receipt_no = numbered.n
FROM numbered WHERE s.id = numbered.id;

WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY payment_date, created_at, id) AS n
  FROM payroll_payments WHERE receipt_no IS NULL
)
UPDATE payroll_payments p SET receipt_no = numbered.n
FROM numbered WHERE p.id = numbered.id;

WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY tenant_id ORDER BY paid_at, created_at, id) AS n
  FROM hr_reimbursements WHERE receipt_no IS NULL AND status = 'paid'
)
UPDATE hr_reimbursements r SET receipt_no = numbered.n
FROM numbered WHERE r.id = numbered.id;

INSERT INTO receipt_sequences (tenant_id, kind, next_no)
SELECT tenant_id, transaction_type, COALESCE(max(receipt_no), 0) + 1
FROM inventory_transactions GROUP BY tenant_id, transaction_type
ON CONFLICT (tenant_id, kind) DO UPDATE SET next_no = GREATEST(receipt_sequences.next_no, EXCLUDED.next_no);

INSERT INTO receipt_sequences (tenant_id, kind, next_no)
SELECT tenant_id, transaction_type || '-payment', COALESCE(max(receipt_no), 0) + 1
FROM account_settlements GROUP BY tenant_id, transaction_type
ON CONFLICT (tenant_id, kind) DO UPDATE SET next_no = GREATEST(receipt_sequences.next_no, EXCLUDED.next_no);

INSERT INTO receipt_sequences (tenant_id, kind, next_no)
SELECT tenant_id, 'employee-payment', COALESCE(max(receipt_no), 0) + 1
FROM payroll_payments GROUP BY tenant_id
ON CONFLICT (tenant_id, kind) DO UPDATE SET next_no = GREATEST(receipt_sequences.next_no, EXCLUDED.next_no);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_transactions_receipt_no_idx
  ON inventory_transactions (tenant_id, transaction_type, receipt_no) WHERE receipt_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS account_settlements_receipt_no_idx
  ON account_settlements (tenant_id, transaction_type, receipt_no) WHERE receipt_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payroll_payments_receipt_no_idx
  ON payroll_payments (tenant_id, receipt_no) WHERE receipt_no IS NOT NULL;

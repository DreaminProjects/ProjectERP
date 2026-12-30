-- Reprice public plans to NPR 499 / 999 / 1,999 per month.
-- Existing subscription snapshots are only lowered from the exact old
-- published prices; custom/lower saved prices are grandfathered unchanged,
-- so no existing workspace gets a surprise increase.
UPDATE billing_plans
SET monthly_price_npr = CASE code
      WHEN 'starter' THEN 499.00
      WHEN 'business' THEN 999.00
      WHEN 'enterprise' THEN 1999.00
      ELSE monthly_price_npr
    END,
    updated_at = now()
WHERE code IN ('starter', 'business', 'enterprise');

ALTER TABLE tenant_subscriptions
  ADD COLUMN IF NOT EXISTS offer_months_remaining INTEGER NOT NULL DEFAULT 0
  CHECK (offer_months_remaining BETWEEN 0 AND 3);

ALTER TABLE subscription_payments
  ADD COLUMN IF NOT EXISTS offer_applied BOOLEAN NOT NULL DEFAULT false;

UPDATE tenant_subscriptions s
SET monthly_price_snapshot_npr = CASE
      WHEN s.monthly_price_snapshot_npr = 900.00 THEN 499.00
      WHEN s.monthly_price_snapshot_npr = 1900.00 THEN 999.00
      WHEN s.monthly_price_snapshot_npr = 2900.00 THEN 1999.00
      ELSE s.monthly_price_snapshot_npr
    END,
    offer_months_remaining = GREATEST(
      3 - (
        SELECT count(*)::integer
        FROM subscription_payments p
        WHERE p.subscription_id = s.id AND p.status = 'verified'
      ),
      0
    ),
    updated_at = now();

UPDATE billing_features
SET description = CASE code
  WHEN 'customer_credit' THEN 'Track customer credit balances and record collections.'
  WHEN 'supplier_credit' THEN 'Track supplier balances and record payments.'
END
WHERE code IN ('customer_credit', 'supplier_credit');

INSERT INTO billing_plan_features (plan_id, feature_code, enabled)
SELECT p.id, f.code, true
FROM billing_plans p
CROSS JOIN billing_features f
WHERE p.code IN ('starter', 'business', 'enterprise')
  AND f.code IN ('customer_credit', 'supplier_credit')
ON CONFLICT (plan_id, feature_code) DO UPDATE SET enabled = true;

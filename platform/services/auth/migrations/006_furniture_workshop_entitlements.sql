INSERT INTO billing_plan_features (plan_id, feature_code, enabled)
SELECT p.id, 'furniture_workshop', true
FROM billing_plans p
WHERE p.code IN ('starter', 'business', 'enterprise')
ON CONFLICT (plan_id, feature_code) DO UPDATE SET enabled = true;

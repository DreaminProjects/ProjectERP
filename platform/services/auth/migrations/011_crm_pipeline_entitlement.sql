INSERT INTO billing_features (code, name, description, category) VALUES
  ('crm_pipeline', 'CRM pipeline', 'Leads, follow-ups and quote conversion.', 'Sales')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description;

INSERT INTO billing_plan_features (plan_id, feature_code, enabled)
SELECT p.id, 'crm_pipeline', true
FROM billing_plans p
WHERE p.code IN ('starter', 'business', 'enterprise')
ON CONFLICT (plan_id, feature_code) DO UPDATE SET enabled = true;

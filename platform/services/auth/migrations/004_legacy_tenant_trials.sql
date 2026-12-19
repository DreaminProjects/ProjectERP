WITH starter_plan AS (
  SELECT id, monthly_price_npr
  FROM billing_plans
  WHERE code = 'starter'
),
existing_tenants AS (
  SELECT t.id AS tenant_id,
         p.id AS plan_id,
         p.monthly_price_npr,
         md5(t.id::text || ':legacy-trial') AS id_hash
  FROM tenants t
  CROSS JOIN starter_plan p
  WHERE NOT EXISTS (
    SELECT 1
    FROM tenant_subscriptions s
    WHERE s.tenant_id = t.id
  )
)
INSERT INTO tenant_subscriptions (
  id, tenant_id, plan_id, status, trial_started_at, trial_ends_at, monthly_price_snapshot_npr
)
SELECT (
         substr(id_hash, 1, 8) || '-' || substr(id_hash, 9, 4) || '-' ||
         substr(id_hash, 13, 4) || '-' || substr(id_hash, 17, 4) || '-' ||
         substr(id_hash, 21, 12)
       )::uuid,
       tenant_id,
       plan_id,
       'trialing',
       now(),
       now() + interval '15 days',
       monthly_price_npr
FROM existing_tenants;

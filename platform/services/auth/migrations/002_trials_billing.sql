CREATE TABLE platform_admins (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE platform_admin_sessions (
  id UUID PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES platform_admins(id),
  family_id UUID NOT NULL,
  token_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by UUID REFERENCES platform_admin_sessions(id)
);

CREATE INDEX platform_admin_sessions_admin_idx ON platform_admin_sessions (admin_id);
CREATE INDEX platform_admin_sessions_family_idx ON platform_admin_sessions (family_id);

CREATE TABLE billing_plans (
  id UUID PRIMARY KEY,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  monthly_price_npr NUMERIC(12, 2) NOT NULL CHECK (monthly_price_npr >= 0),
  max_users INTEGER NOT NULL CHECK (max_users > 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE billing_features (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 80),
  configurable BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE billing_plan_features (
  plan_id UUID NOT NULL REFERENCES billing_plans(id) ON DELETE CASCADE,
  feature_code TEXT NOT NULL REFERENCES billing_features(code),
  enabled BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (plan_id, feature_code)
);

INSERT INTO billing_plans (id, code, name, monthly_price_npr, max_users) VALUES
  ('19233bb0-7422-4c0b-9a7f-dc7eec620001', 'starter', 'Starter', 900.00, 1),
  ('19233bb0-7422-4c0b-9a7f-dc7eec620002', 'business', 'Business', 1900.00, 5),
  ('19233bb0-7422-4c0b-9a7f-dc7eec620003', 'enterprise', 'Enterprise', 2900.00, 10)
ON CONFLICT (code) DO NOTHING;

INSERT INTO billing_features (code, name, description, category) VALUES
  ('inventory', 'Inventory & stock', 'Track products, quantities, and stock movements.', 'Operations'),
  ('sales', 'Sales & invoices', 'Record sales and issue invoices.', 'Operations'),
  ('purchases', 'Purchases & suppliers', 'Record purchases and supplier activity.', 'Operations'),
  ('attendance', 'Staff attendance', 'Track full-time and part-time attendance.', 'People'),
  ('staff_payments', 'Staff payments', 'Record full and partial staff payments.', 'People'),
  ('accounting', 'Accounting & cashbook', 'Track cashbook and accounting entries.', 'Finance'),
  ('customer_credit', 'Customer credit', 'Track customer credit balances and record collections.', 'Credit'),
  ('supplier_credit', 'Supplier credit', 'Track supplier balances and record payments.', 'Credit'),
  ('furniture_workshop', 'Furniture workshop', 'Manage custom orders and workshop workflows.', 'Industry'),
  ('tile_calculator', 'Tiles & marble calculator', 'Calculate areas, boxes, and material estimates.', 'Industry'),
  ('hardware_units', 'Hardware units', 'Support hardware-specific units and stock workflows.', 'Industry'),
  ('business_reports', 'Business reports', 'View operational and financial reports.', 'Insights'),
  ('ai_chatbot', 'AI business assistant', 'Ask questions about business records.', 'Intelligence'),
  ('bill_scanning', 'Bill scanning', 'Extract fields from supplier bill images.', 'Intelligence'),
  ('ocr', 'OCR extraction', 'Recognize text in uploaded documents.', 'Intelligence'),
  ('voice_assistant', 'Voice assistant', 'Use voice input for assistant workflows.', 'Intelligence'),
  ('ai_record_drafts', 'AI record drafts', 'Prepare proposed records for user confirmation.', 'Intelligence')
ON CONFLICT (code) DO NOTHING;

INSERT INTO billing_plan_features (plan_id, feature_code, enabled)
SELECT p.id, f.code,
       CASE
         WHEN p.code = 'starter' THEN f.code IN (
           'inventory', 'sales', 'purchases', 'customer_credit', 'supplier_credit', 'furniture_workshop'
         )
         WHEN p.code = 'business' THEN f.code IN (
           'inventory', 'sales', 'purchases', 'attendance', 'staff_payments', 'accounting', 'business_reports',
           'customer_credit', 'supplier_credit', 'furniture_workshop'
         )
         WHEN p.code = 'enterprise' THEN true
         ELSE false
       END
FROM billing_plans p
CROSS JOIN billing_features f
ON CONFLICT (plan_id, feature_code) DO NOTHING;

CREATE TABLE trial_requests (
  id UUID PRIMARY KEY,
  company_name TEXT NOT NULL CHECK (length(trim(company_name)) BETWEEN 2 AND 160),
  company_domain TEXT CHECK (company_domain IS NULL OR length(company_domain) <= 253),
  business_type TEXT NOT NULL CHECK (business_type IN ('furniture', 'tiles_marble', 'hardware')),
  location TEXT NOT NULL CHECK (length(trim(location)) BETWEEN 1 AND 160),
  expected_monthly_sales_npr NUMERIC(12, 2) CHECK (
    expected_monthly_sales_npr IS NULL OR expected_monthly_sales_npr >= 0
  ),
  owner_email TEXT NOT NULL CHECK (length(owner_email) <= 254),
  owner_name TEXT NOT NULL CHECK (length(trim(owner_name)) BETWEEN 1 AND 160),
  selected_plan_id UUID NOT NULL REFERENCES billing_plans(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  decided_by UUID REFERENCES platform_admins(id),
  rejection_reason TEXT
);

CREATE INDEX trial_requests_status_time_idx ON trial_requests (status, submitted_at DESC);
CREATE INDEX trial_requests_email_idx ON trial_requests (lower(owner_email));

CREATE TABLE tenant_subscriptions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id),
  plan_id UUID NOT NULL REFERENCES billing_plans(id),
  status TEXT NOT NULL CHECK (status IN ('trialing', 'expired', 'active', 'suspended')),
  trial_started_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  period_started_at TIMESTAMPTZ,
  period_ends_at TIMESTAMPTZ,
  monthly_price_snapshot_npr NUMERIC(12, 2) NOT NULL CHECK (monthly_price_snapshot_npr >= 0),
  discount_type TEXT CHECK (discount_type IN ('fixed', 'percentage')),
  discount_value NUMERIC(12, 2) CHECK (discount_value IS NULL OR discount_value >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (status = 'trialing' AND trial_started_at IS NOT NULL AND trial_ends_at > trial_started_at)
    OR status <> 'trialing'
  ),
  CHECK (
    (discount_type IS NULL AND discount_value IS NULL)
    OR (discount_type IS NOT NULL AND discount_value IS NOT NULL)
  ),
  CHECK (discount_type <> 'percentage' OR discount_value <= 100)
);

CREATE TABLE subscription_payments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  subscription_id UUID NOT NULL REFERENCES tenant_subscriptions(id),
  submitted_by UUID NOT NULL,
  base_amount_npr NUMERIC(12, 2) NOT NULL CHECK (base_amount_npr > 0),
  discount_type TEXT CHECK (discount_type IN ('fixed', 'percentage')),
  discount_value NUMERIC(12, 2) CHECK (discount_value IS NULL OR discount_value >= 0),
  discount_amount_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount_npr >= 0),
  payable_amount_npr NUMERIC(12, 2) NOT NULL CHECK (payable_amount_npr >= 0),
  transaction_reference TEXT NOT NULL CHECK (length(trim(transaction_reference)) BETWEEN 1 AND 160),
  receipt_content_type TEXT NOT NULL CHECK (
    receipt_content_type IN ('image/jpeg', 'image/png', 'application/pdf')
  ),
  receipt_file_name TEXT NOT NULL CHECK (length(trim(receipt_file_name)) BETWEEN 1 AND 180),
  receipt_bytes BYTEA NOT NULL CHECK (
    octet_length(receipt_bytes) BETWEEN 1 AND 5242880
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES platform_admins(id),
  admin_note TEXT,
  UNIQUE (tenant_id, transaction_reference),
  FOREIGN KEY (submitted_by, tenant_id) REFERENCES users (id, tenant_id),
  CHECK (discount_amount_npr <= base_amount_npr),
  CHECK (payable_amount_npr = base_amount_npr - discount_amount_npr)
);

CREATE INDEX subscription_payments_status_time_idx
  ON subscription_payments (status, submitted_at DESC);
CREATE INDEX subscription_payments_tenant_time_idx
  ON subscription_payments (tenant_id, submitted_at DESC);

CREATE TABLE platform_admin_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_id UUID NOT NULL REFERENCES platform_admins(id),
  action TEXT NOT NULL CHECK (length(trim(action)) BETWEEN 1 AND 100),
  entity_type TEXT NOT NULL CHECK (length(trim(entity_type)) BETWEEN 1 AND 80),
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX platform_admin_audit_time_idx ON platform_admin_audit (created_at DESC);

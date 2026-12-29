-- Platform admin control center: settings, discount codes, email delivery log.
CREATE TABLE platform_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  platform_name TEXT NOT NULL DEFAULT 'Softvisory' CHECK (length(trim(platform_name)) BETWEEN 1 AND 80),
  support_email TEXT NOT NULL DEFAULT '' CHECK (length(support_email) <= 254),
  trial_days INTEGER NOT NULL DEFAULT 15 CHECK (trial_days BETWEEN 1 AND 90),
  activation_expiry_hours INTEGER NOT NULL DEFAULT 48 CHECK (activation_expiry_hours BETWEEN 1 AND 336),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO platform_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE discount_codes (
  id UUID PRIMARY KEY,
  code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{2,31}$'),
  discount_type TEXT NOT NULL CHECK (discount_type IN ('fixed', 'percentage')),
  discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),
  plan_code TEXT CHECK (plan_code IS NULL OR plan_code ~ '^[a-z][a-z0-9_]{1,31}$'),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES platform_admins(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (discount_type <> 'percentage' OR discount_value <= 100),
  CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

ALTER TABLE subscription_payments
  ADD COLUMN discount_code TEXT CHECK (discount_code IS NULL OR length(discount_code) <= 32);

CREATE TABLE email_delivery_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipient TEXT NOT NULL CHECK (length(recipient) <= 254),
  subject TEXT NOT NULL CHECK (length(subject) <= 300),
  status TEXT NOT NULL CHECK (status IN ('sent', 'not_configured', 'failed')),
  provider_id TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX email_delivery_log_time_idx ON email_delivery_log (created_at DESC);

-- CRM Pipeline: leads before they become customers, with follow-up activities.
CREATE TABLE IF NOT EXISTS crm_leads (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  company TEXT NOT NULL DEFAULT '' CHECK (length(company) <= 160),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  email TEXT NOT NULL DEFAULT '' CHECK (
    length(email) <= 254 AND (email = '' OR email ~* '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
  ),
  address TEXT NOT NULL DEFAULT '' CHECK (length(address) <= 300),
  source TEXT NOT NULL DEFAULT 'walk_in' CHECK (
    source IN ('walk_in','phone','whatsapp','facebook','instagram','referral','website','exhibition','other')
  ),
  product_interest TEXT NOT NULL DEFAULT '' CHECK (length(product_interest) <= 240),
  expected_amount_npr NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (expected_amount_npr >= 0),
  probability INTEGER NOT NULL DEFAULT 20 CHECK (probability BETWEEN 0 AND 100),
  stage TEXT NOT NULL DEFAULT 'new' CHECK (
    stage IN ('new','contacted','quote_sent','negotiation','won','lost')
  ),
  assigned_employee_id UUID,
  assigned_user_id UUID,
  next_follow_up_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  lost_reason TEXT NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 300),
  customer_id UUID,
  quote_document_id UUID,
  custom_order_id UUID,
  sale_transaction_id UUID,
  converted_at TIMESTAMPTZ,
  stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_employee_id) REFERENCES people_records (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES account_parties (tenant_id, id) ON DELETE SET NULL,
  CHECK (stage <> 'lost' OR length(trim(lost_reason)) > 0),
  CHECK (stage <> 'won' OR customer_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS crm_leads_tenant_stage_idx ON crm_leads (tenant_id, stage, next_follow_up_at);
CREATE INDEX IF NOT EXISTS crm_leads_tenant_phone_idx ON crm_leads (tenant_id, phone) WHERE phone <> '';
CREATE INDEX IF NOT EXISTS crm_leads_tenant_email_idx ON crm_leads (tenant_id, lower(email)) WHERE email <> '';

CREATE TABLE IF NOT EXISTS crm_activities (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  lead_id UUID NOT NULL,
  activity_type TEXT NOT NULL CHECK (
    activity_type IN ('call','whatsapp','email','meeting','note','quote','follow_up','stage','conversion')
  ),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  details TEXT NOT NULL DEFAULT '' CHECK (length(details) <= 2000),
  due_at TIMESTAMPTZ,
  done_at TIMESTAMPTZ,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, lead_id) REFERENCES crm_leads (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS crm_activities_lead_idx ON crm_activities (tenant_id, lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_activities_due_idx ON crm_activities (tenant_id, due_at) WHERE done_at IS NULL;

-- Assistant may propose a lead draft; nothing posts until Confirm.
ALTER TABLE draft_actions DROP CONSTRAINT IF EXISTS draft_actions_intent_check;
ALTER TABLE draft_actions ADD CONSTRAINT draft_actions_intent_check
  CHECK (intent IN ('record_sale','record_purchase','record_payment','create_lead'));

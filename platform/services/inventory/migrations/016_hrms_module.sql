-- HRMS module (reversible trial): extends people_records, never rewrites
-- existing employee/attendance/payroll rows. All tables tenant-scoped.
ALTER TABLE people_records
  ADD COLUMN IF NOT EXISTS employee_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS department_id UUID,
  ADD COLUMN IF NOT EXISTS designation_id UUID,
  ADD COLUMN IF NOT EXISTS join_date DATE,
  ADD COLUMN IF NOT EXISTS contract_type TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS emergency_contact TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pan TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account_masked TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS hr_departments (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, name)
);
CREATE TABLE IF NOT EXISTS hr_designations (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, department_id UUID,
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT '',
  salary_min_npr NUMERIC(12,2) NOT NULL DEFAULT 0, salary_max_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, name),
  FOREIGN KEY (tenant_id, department_id) REFERENCES hr_departments (tenant_id, id)
);
ALTER TABLE attendance_entries
  ADD COLUMN IF NOT EXISTS check_in TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS check_out TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
CREATE TABLE IF NOT EXISTS hr_attendance_tokens (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, token_hash)
);
CREATE TABLE IF NOT EXISTS hr_leave_policies (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, name TEXT NOT NULL,
  days_per_year NUMERIC(6,2) NOT NULL DEFAULT 0, accrual TEXT NOT NULL DEFAULT 'yearly',
  carry_forward BOOLEAN NOT NULL DEFAULT false, requires_approval BOOLEAN NOT NULL DEFAULT true,
  active BOOLEAN NOT NULL DEFAULT true, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id), UNIQUE (tenant_id, name)
);
CREATE TABLE IF NOT EXISTS hr_leave_requests (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, person_id UUID NOT NULL, policy_id UUID,
  leave_type TEXT NOT NULL, start_date DATE NOT NULL, end_date DATE NOT NULL,
  days NUMERIC(6,2) NOT NULL, reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by UUID, decided_at TIMESTAMPTZ, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id),
  CHECK (end_date >= start_date AND days > 0),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES hr_leave_policies (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_holidays (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, name TEXT NOT NULL,
  holiday_date DATE NOT NULL, bs_label TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual',
  created_by UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, holiday_date, name)
);
CREATE TABLE IF NOT EXISTS hr_shift_templates (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, name TEXT NOT NULL,
  start_time TEXT NOT NULL, end_time TEXT NOT NULL, break_minutes INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id), UNIQUE (tenant_id, name)
);
CREATE TABLE IF NOT EXISTS hr_shift_assignments (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, person_id UUID NOT NULL, shift_id UUID NOT NULL,
  work_date DATE NOT NULL, note TEXT NOT NULL DEFAULT '', published BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, person_id, work_date),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES hr_shift_templates (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_salary_structures (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, person_id UUID NOT NULL,
  basic_npr NUMERIC(12,2) NOT NULL DEFAULT 0, hra_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  transport_npr NUMERIC(12,2) NOT NULL DEFAULT 0, other_allowance_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_npr NUMERIC(12,2) NOT NULL DEFAULT 0, ssf_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  pf_npr NUMERIC(12,2) NOT NULL DEFAULT 0, cit_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_deduction_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, person_id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_payroll_runs (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, period_start DATE NOT NULL, period_end DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','paid')),
  gross_npr NUMERIC(14,2) NOT NULL DEFAULT 0, deductions_npr NUMERIC(14,2) NOT NULL DEFAULT 0,
  net_npr NUMERIC(14,2) NOT NULL DEFAULT 0, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, period_start, period_end), CHECK (period_end >= period_start)
);
CREATE TABLE IF NOT EXISTS hr_payslips (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, run_id UUID NOT NULL, person_id UUID NOT NULL,
  obligation_id UUID, gross_npr NUMERIC(12,2) NOT NULL, deductions_npr NUMERIC(12,2) NOT NULL,
  advance_deduction_npr NUMERIC(12,2) NOT NULL DEFAULT 0, net_npr NUMERIC(12,2) NOT NULL,
  components JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, run_id, person_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES hr_payroll_runs (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_advances (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, person_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('advance','credit','recovery')),
  amount_npr NUMERIC(12,2) NOT NULL CHECK (amount_npr > 0),
  recovered_npr NUMERIC(12,2) NOT NULL DEFAULT 0, monthly_deduction_npr NUMERIC(12,2) NOT NULL DEFAULT 0,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE, reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','recovered','cancelled')),
  created_by UUID NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_reimbursements (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, person_id UUID NOT NULL,
  category TEXT NOT NULL, amount_npr NUMERIC(12,2) NOT NULL CHECK (amount_npr > 0),
  claim_date DATE NOT NULL DEFAULT CURRENT_DATE, description TEXT NOT NULL DEFAULT '',
  receipt_reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','paid')),
  decided_by UUID, paid_at TIMESTAMPTZ, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_messages (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, channel TEXT NOT NULL DEFAULT 'internal'
    CHECK (channel IN ('internal','announcement')),
  subject TEXT NOT NULL, body TEXT NOT NULL, audience TEXT NOT NULL DEFAULT 'all',
  pinned BOOLEAN NOT NULL DEFAULT false, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_message_templates (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('whatsapp','sms')),
  name TEXT NOT NULL, body TEXT NOT NULL, created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id), UNIQUE (tenant_id, channel, name)
);
CREATE TABLE IF NOT EXISTS hr_outbox (
  id UUID PRIMARY KEY, tenant_id UUID NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('whatsapp','sms')),
  recipient_name TEXT NOT NULL DEFAULT '', recipient_phone TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'provider_not_configured'
    CHECK (status IN ('provider_not_configured','queued','sent','failed')),
  provider_reference TEXT NOT NULL DEFAULT '', created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (tenant_id, id)
);
CREATE TABLE IF NOT EXISTS hr_settings (
  tenant_id UUID PRIMARY KEY, settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_leave_tenant_status_idx ON hr_leave_requests (tenant_id, status, start_date);
CREATE INDEX IF NOT EXISTS hr_shift_tenant_date_idx ON hr_shift_assignments (tenant_id, work_date);
CREATE INDEX IF NOT EXISTS hr_outbox_tenant_created_idx ON hr_outbox (tenant_id, created_at DESC);

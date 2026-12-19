CREATE TABLE people_records (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  record_type TEXT NOT NULL CHECK (record_type IN ('employee', 'payee')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  email TEXT NOT NULL DEFAULT '' CHECK (
    length(email) <= 254 AND (email = '' OR email ~* '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
  ),
  employment_type TEXT CHECK (employment_type IN ('full_time', 'part_time', 'daily_wage')),
  pay_basis TEXT NOT NULL CHECK (pay_basis IN ('monthly', 'hourly', 'daily', 'manual')),
  base_rate_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (base_rate_npr >= 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (record_type = 'employee' AND employment_type IS NOT NULL AND pay_basis <> 'manual')
    OR (record_type = 'payee' AND employment_type IS NULL)
  ),
  UNIQUE (tenant_id, id)
);

CREATE INDEX people_records_tenant_active_name_idx
  ON people_records (tenant_id, active, lower(name));

CREATE TABLE attendance_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  person_id UUID NOT NULL,
  attendance_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present', 'absent', 'leave')),
  hours_worked NUMERIC(4, 2) NOT NULL DEFAULT 0 CHECK (hours_worked BETWEEN 0 AND 24),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 240),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status = 'present' OR hours_worked = 0),
  UNIQUE (tenant_id, person_id, attendance_date),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id)
);

CREATE INDEX attendance_entries_tenant_date_idx
  ON attendance_entries (tenant_id, attendance_date DESC);

CREATE TABLE payroll_obligations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  person_id UUID NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  amount_due_npr NUMERIC(12, 2) NOT NULL CHECK (amount_due_npr > 0),
  amount_paid_npr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (
    amount_paid_npr >= 0 AND amount_paid_npr <= amount_due_npr
  ),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, person_id, period_start, period_end),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people_records (tenant_id, id)
);

CREATE TABLE payroll_payments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  obligation_id UUID NOT NULL,
  amount_npr NUMERIC(12, 2) NOT NULL CHECK (amount_npr > 0),
  payment_date DATE NOT NULL,
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, obligation_id)
    REFERENCES payroll_obligations (tenant_id, id)
);

CREATE INDEX payroll_obligations_tenant_period_idx
  ON payroll_obligations (tenant_id, period_end DESC);

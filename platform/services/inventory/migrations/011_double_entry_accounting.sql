-- Phase 4: Double-Entry Chart of Accounts & Journal Entries

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  account_code TEXT NOT NULL CHECK (length(trim(account_code)) BETWEEN 1 AND 24),
  account_name TEXT NOT NULL CHECK (length(trim(account_name)) BETWEEN 1 AND 120),
  account_type TEXT NOT NULL CHECK (account_type IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, account_code)
);

CREATE INDEX IF NOT EXISTS coa_tenant_type_idx
  ON chart_of_accounts (tenant_id, account_type, account_code);

CREATE TABLE IF NOT EXISTS journal_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  entry_number TEXT NOT NULL CHECK (length(trim(entry_number)) BETWEEN 3 AND 40),
  entry_date DATE NOT NULL,
  reference TEXT NOT NULL DEFAULT '' CHECK (length(reference) <= 120),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  total_debit_npr NUMERIC(18, 2) NOT NULL CHECK (total_debit_npr > 0),
  total_credit_npr NUMERIC(18, 2) NOT NULL CHECK (total_credit_npr > 0 AND total_credit_npr = total_debit_npr),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, entry_number)
);

CREATE INDEX IF NOT EXISTS journal_entries_tenant_date_idx
  ON journal_entries (tenant_id, entry_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS journal_entry_lines (
  id UUID PRIMARY KEY,
  journal_entry_id UUID NOT NULL REFERENCES journal_entries (id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL,
  account_id UUID NOT NULL REFERENCES chart_of_accounts (id) ON DELETE RESTRICT,
  debit_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (debit_npr >= 0),
  credit_npr NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (credit_npr >= 0),
  memo TEXT NOT NULL DEFAULT '' CHECK (length(memo) <= 300),
  CHECK ((debit_npr > 0 AND credit_npr = 0) OR (credit_npr > 0 AND debit_npr = 0))
);

CREATE INDEX IF NOT EXISTS journal_entry_lines_entry_idx
  ON journal_entry_lines (journal_entry_id);

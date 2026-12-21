-- Voice MVP slice 1: agent-proposed draft actions, human confirm/edit before posting.
CREATE TABLE IF NOT EXISTS draft_actions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  intent TEXT NOT NULL CHECK (intent IN ('record_sale', 'record_purchase', 'record_payment')),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'confirmed', 'edited', 'rejected', 'posted', 'failed', 'expired')),
  source TEXT NOT NULL DEFAULT 'text' CHECK (source IN ('voice', 'text', 'whatsapp')),
  transcript TEXT NOT NULL DEFAULT '' CHECK (length(transcript) <= 2000),
  language TEXT NOT NULL DEFAULT 'mixed' CHECK (language IN ('ne', 'en', 'mixed')),
  payload JSONB NOT NULL,
  confidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key UUID NOT NULL,
  created_by UUID NOT NULL,
  confirmed_by UUID,
  posted_ref TEXT,
  error_message TEXT NOT NULL DEFAULT '' CHECK (length(error_message) <= 500),
  edit_count INTEGER NOT NULL DEFAULT 0 CHECK (edit_count >= 0),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS draft_actions_tenant_status_idx
  ON draft_actions (tenant_id, status, created_at DESC);

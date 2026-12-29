-- Phase 1 free WhatsApp lead links: manual capture only, no Cloud API/webhook.
CREATE TABLE IF NOT EXISTS whatsapp_lead_settings (
  tenant_id UUID PRIMARY KEY,
  shop_phone TEXT NOT NULL DEFAULT '' CHECK (length(shop_phone) <= 20),
  updated_by UUID NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS whatsapp_lead_campaigns (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  channel TEXT NOT NULL CHECK (channel IN ('facebook','instagram','tiktok','shop','website','other')),
  product TEXT NOT NULL DEFAULT '' CHECK (length(product) <= 160),
  language TEXT NOT NULL CHECK (language IN ('roman_nepali','english')),
  message TEXT NOT NULL CHECK (length(trim(message)) BETWEEN 1 AND 1000),
  code TEXT NOT NULL CHECK (code ~ '^WA-[A-Z0-9-]{3,40}$'),
  archived BOOLEAN NOT NULL DEFAULT false,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
CREATE INDEX IF NOT EXISTS whatsapp_campaigns_tenant_idx
  ON whatsapp_lead_campaigns (tenant_id, archived, created_at DESC);

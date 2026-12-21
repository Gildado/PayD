ALTER TABLE webhook_subscriptions
  ADD COLUMN IF NOT EXISTS previous_secret TEXT,
  ADD COLUMN IF NOT EXISTS previous_secret_expires_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE contract_upgrade_logs
  ADD COLUMN IF NOT EXISTS target_version TEXT;

INSERT INTO webhook_event_types (name, description, category, example_payload)
VALUES (
  'storage.rent.expiring',
  'Fired when a monitored Soroban ledger entry approaches its expiry threshold',
  'storage',
  '{"contractLabel":"bulk_payment:Admin","daysRemaining":2,"liveUntilLedgerSeq":123456}'
)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS storage_rent_alerts (
  id BIGSERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  contract_label TEXT NOT NULL,
  ledger_key_xdr TEXT NOT NULL,
  live_until_ledger_seq BIGINT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, contract_label, ledger_key_xdr, live_until_ledger_seq)
);

CREATE INDEX IF NOT EXISTS idx_storage_rent_alerts_org_created
  ON storage_rent_alerts (organization_id, created_at DESC);

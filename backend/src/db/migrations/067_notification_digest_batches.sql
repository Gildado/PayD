-- Migration 067: Notification Digest Batching Tables (#2032)
-- Description: Persists notification digest batches and grouped events so high-volume
--              notifications are batched durably across worker restarts without duplicates.

CREATE TABLE IF NOT EXISTS notification_digest_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_key TEXT NOT NULL,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  resource_key TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'processing', 'delivered', 'failed')),
  window_start TIMESTAMP NOT NULL DEFAULT NOW(),
  window_end TIMESTAMP NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  delivered_at TIMESTAMP,
  error_message TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Enforce at most one open batch per grouping key so concurrent arrivals merge cleanly
-- and events arriving after finalization automatically start a new batch.
CREATE UNIQUE INDEX IF NOT EXISTS idx_digest_batches_open_group
  ON notification_digest_batches(group_key)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_digest_batches_status_window_end
  ON notification_digest_batches(status, window_end);

CREATE INDEX IF NOT EXISTS idx_digest_batches_org_emp
  ON notification_digest_batches(organization_id, employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_digest_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES notification_digest_batches(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  resource_name TEXT,
  resource_url TEXT,
  summary TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  occurred_at TIMESTAMP NOT NULL DEFAULT NOW(),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_digest_events_batch_occurred
  ON notification_digest_events(batch_id, occurred_at DESC);

COMMENT ON TABLE notification_digest_batches IS 'Durable digest batch windows grouping high-volume notifications by recipient, category, and resource';
COMMENT ON TABLE notification_digest_events IS 'Deduplicated notification events belonging to a digest batch';

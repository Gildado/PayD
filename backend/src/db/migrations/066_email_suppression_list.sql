-- Migration 066: Email Bounce and Complaint Suppression List (#2033)
-- Description: Adds persistent email suppression tracking with soft-bounce counting,
--              idempotent provider event logging, and administrative override audit trail.

CREATE TABLE IF NOT EXISTS email_suppressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'tracking', 'overridden')),
  suppression_reason TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('hard_bounce', 'soft_bounce', 'complaint', 'manual')),
  provider TEXT CHECK (provider IN ('sendgrid', 'resend', 'manual')),
  soft_bounce_count INTEGER NOT NULL DEFAULT 0 CHECK (soft_bounce_count >= 0),
  first_event_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_event_at TIMESTAMP NOT NULL DEFAULT NOW(),
  suppressed_at TIMESTAMP,
  overridden_at TIMESTAMP,
  overridden_by TEXT,
  override_reason TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_suppressions_email_status
  ON email_suppressions(normalized_email, status);
CREATE INDEX IF NOT EXISTS idx_email_suppressions_status
  ON email_suppressions(status);
CREATE INDEX IF NOT EXISTS idx_email_suppressions_last_event_at
  ON email_suppressions(last_event_at DESC);

CREATE TABLE IF NOT EXISTS email_suppression_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_email TEXT NOT NULL,
  event_key TEXT UNIQUE,
  event_type TEXT NOT NULL CHECK (event_type IN ('hard_bounce', 'soft_bounce', 'complaint', 'override', 'manual_suppress')),
  provider TEXT,
  message_id TEXT,
  reason TEXT,
  actor_id TEXT,
  event_timestamp TIMESTAMP NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_suppression_events_email_ts
  ON email_suppression_events(normalized_email, event_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_email_suppression_events_type
  ON email_suppression_events(event_type);

-- Backfill any existing invalid_emails records safely without overwriting newer entries
INSERT INTO email_suppressions (
  normalized_email,
  status,
  suppression_reason,
  event_type,
  provider,
  soft_bounce_count,
  first_event_at,
  last_event_at,
  suppressed_at,
  created_at,
  updated_at
)
SELECT
  LOWER(TRIM(email)),
  'active',
  reason,
  'hard_bounce',
  NULL,
  0,
  flagged_at,
  flagged_at,
  flagged_at,
  created_at,
  NOW()
FROM invalid_emails
WHERE email IS NOT NULL AND TRIM(email) <> ''
ON CONFLICT (normalized_email) DO NOTHING;

COMMENT ON TABLE email_suppressions IS 'Normalized email suppression list for hard bounces, soft bounce thresholds, complaints, and audited admin overrides';
COMMENT ON TABLE email_suppression_events IS 'Append-only audit and idempotency log of email bounce, complaint, and suppression override events';

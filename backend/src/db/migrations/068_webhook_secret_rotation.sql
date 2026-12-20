-- Migration 068: Add per-subscription previous secret columns for zero-downtime webhook secret rotation (#1999)
ALTER TABLE webhook_subscriptions
    ADD COLUMN IF NOT EXISTS previous_secret TEXT,
    ADD COLUMN IF NOT EXISTS previous_secret_expires_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_webhook_subscriptions_prev_secret_exp
    ON webhook_subscriptions(previous_secret_expires_at)
    WHERE previous_secret IS NOT NULL;

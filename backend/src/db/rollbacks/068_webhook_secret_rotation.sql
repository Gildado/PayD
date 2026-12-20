-- Rollback 068: Remove webhook secret rotation columns
DROP INDEX IF EXISTS idx_webhook_subscriptions_prev_secret_exp;

ALTER TABLE webhook_subscriptions
    DROP COLUMN IF EXISTS previous_secret_expires_at,
    DROP COLUMN IF EXISTS previous_secret;

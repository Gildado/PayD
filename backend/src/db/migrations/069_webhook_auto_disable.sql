-- Add consecutive failure counter and disabled_at timestamp to webhook_subscriptions
ALTER TABLE webhook_subscriptions 
ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0,
ADD COLUMN disabled_at TIMESTAMP WITH TIME ZONE;

-- Add index for tracking disabled subscriptions
CREATE INDEX idx_webhook_subscriptions_disabled ON webhook_subscriptions(disabled_at) WHERE disabled_at IS NOT NULL;

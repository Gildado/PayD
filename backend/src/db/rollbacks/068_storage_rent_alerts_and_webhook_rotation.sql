DROP TABLE IF EXISTS storage_rent_alerts;

DELETE FROM webhook_event_types WHERE name = 'storage.rent.expiring';

ALTER TABLE webhook_subscriptions
  DROP COLUMN IF EXISTS previous_secret,
  DROP COLUMN IF EXISTS previous_secret_expires_at;

ALTER TABLE contract_upgrade_logs
  DROP COLUMN IF EXISTS target_version;

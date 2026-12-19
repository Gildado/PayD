-- Persist private personal-data archives and immutable access events.
CREATE TABLE IF NOT EXISTS personal_data_exports (
  id UUID PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'expired')),
  archive_data BYTEA,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_personal_data_exports_expiry
  ON personal_data_exports (expires_at);
CREATE INDEX IF NOT EXISTS idx_personal_data_exports_user_created
  ON personal_data_exports (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS personal_data_export_access_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER NOT NULL,
  export_id UUID,
  event TEXT NOT NULL CHECK (
    event IN ('requested', 'status_access', 'status_denied', 'download_access', 'download_denied', 'expired', 'completed', 'failed')
  ),
  succeeded BOOLEAN NOT NULL,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_personal_data_export_access_logs_user_created
  ON personal_data_export_access_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_data_export_access_logs_export
  ON personal_data_export_access_logs (export_id, created_at DESC);
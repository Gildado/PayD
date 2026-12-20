-- =============================================================================
-- Migration 063: Tamper-evident hash chain for audit tables
-- Purpose : Migration 059 makes audit rows append-only, but a database owner
--           (or someone able to disable triggers) can still alter rows
--           silently. Storing the hash of every entry plus the hash of the
--           previous entry in the same organization's chain makes such
--           alterations detectable during an integrity check.
--
-- Chained tables:
--   * audit_logs          (organization_id may be NULL -> one system chain)
--   * admin_audit_log
--   * payroll_audit_logs
--   * org_audit_log
--
-- Design  :
--   * Each table has its own chain per organization_id (NULL is treated as a
--     separate "system" partition for audit_logs).
--   * hash      = SHA-256 of the canonical JSONB row (all columns except
--                 `hash`, with created_at normalised to UTC). This binds the
--                 stored content to the hash.
--   * prev_hash = hash of the previous row in the same table + organization
--                 chain (NULL for the first row/genesis entry).
--   * A BEFORE INSERT trigger computes both values. It takes a transaction
--     advisory lock per (table, organization) and assigns the serial id while
--     holding the lock, so concurrent inserts cannot fork the chain.
--
-- Limits  : see docs/AUDIT_LOG_INTEGRITY.md. A hash chain is tamper-evident
--           only if the verifier can trust at least one reference outside the
--           database (or the verifier runs before any attacker can rewrite the
--           whole chain). It proves internal consistency, not that logged
--           events actually happened or that the application logged truthfully.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Hash helper (PostgreSQL built-in sha256, no pgcrypto dependency)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_chain_payload_hash(p_payload JSONB)
RETURNS VARCHAR(64) AS $$
  SELECT encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex');
$$ LANGUAGE sql IMMUTABLE STRICT;

COMMENT ON FUNCTION audit_chain_payload_hash(JSONB) IS
  'Returns the lowercase hex SHA-256 of the canonical JSONB payload used by the audit hash chain.';

-- ---------------------------------------------------------------------------
-- 2. Add chain columns to every append-only organization-scoped audit table
-- ---------------------------------------------------------------------------
ALTER TABLE audit_logs         ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64);
ALTER TABLE audit_logs         ADD COLUMN IF NOT EXISTS hash      VARCHAR(64);
ALTER TABLE admin_audit_log    ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64);
ALTER TABLE admin_audit_log    ADD COLUMN IF NOT EXISTS hash      VARCHAR(64);
ALTER TABLE payroll_audit_logs ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64);
ALTER TABLE payroll_audit_logs ADD COLUMN IF NOT EXISTS hash      VARCHAR(64);
ALTER TABLE org_audit_log      ADD COLUMN IF NOT EXISTS prev_hash VARCHAR(64);
ALTER TABLE org_audit_log      ADD COLUMN IF NOT EXISTS hash      VARCHAR(64);

COMMENT ON COLUMN audit_logs.prev_hash IS
  'Hash of the previous audit_logs entry for the same organization (NULL for genesis).';
COMMENT ON COLUMN audit_logs.hash IS
  'SHA-256 hash of this audit_logs row content (excluding hash itself).';
COMMENT ON COLUMN admin_audit_log.prev_hash IS
  'Hash of the previous admin_audit_log entry for the same organization (NULL for genesis).';
COMMENT ON COLUMN admin_audit_log.hash IS
  'SHA-256 hash of this admin_audit_log row content (excluding hash itself).';
COMMENT ON COLUMN payroll_audit_logs.prev_hash IS
  'Hash of the previous payroll_audit_logs entry for the same organization (NULL for genesis).';
COMMENT ON COLUMN payroll_audit_logs.hash IS
  'SHA-256 hash of this payroll_audit_logs row content (excluding hash itself).';
COMMENT ON COLUMN org_audit_log.prev_hash IS
  'Hash of the previous org_audit_log entry for the same organization (NULL for genesis).';
COMMENT ON COLUMN org_audit_log.hash IS
  'SHA-256 hash of this org_audit_log row content (excluding hash itself).';

-- ---------------------------------------------------------------------------
-- 3. Backfill existing rows into per-organization chains ordered by id.
--    Migration 059 blocks UPDATE on these tables, and org_audit_log's no-op
--    UPDATE rule would swallow the backfill, so both are temporarily bypassed
--    inside this single transactional migration and restored afterwards.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t                TEXT;
  v_reg            REGCLASS;
  v_ts_expr        TEXT;
  v_had_trigger    BOOLEAN;
  v_had_no_update  BOOLEAN;
  v_had_no_delete  BOOLEAN;
  rec_org          RECORD;
  rec_row          RECORD;
  v_org            INTEGER;
  v_prev           VARCHAR(64);
  v_hash           VARCHAR(64);
  v_payload        TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_logs',
    'admin_audit_log',
    'payroll_audit_logs',
    'org_audit_log'
  ]
  LOOP
    v_reg := to_regclass(format('%I.%I', current_schema(), t));
    IF v_reg IS NULL THEN
      CONTINUE;
    END IF;

    v_had_trigger := EXISTS (
      SELECT 1
      FROM pg_trigger
      WHERE tgrelid = v_reg
        AND tgname = t || '_append_only'
        AND NOT tgisinternal
    );
    IF v_had_trigger THEN
      EXECUTE format('ALTER TABLE %s DISABLE TRIGGER %I', v_reg, t || '_append_only');
    END IF;

    -- Some audit tables (admin_audit_log from 048, org_audit_log from 035)
    -- also have no-op UPDATE/DELETE rules that would silently swallow the
    -- backfill UPDATEs. Temporarily drop them and restore afterwards.
    v_had_no_update := EXISTS (
      SELECT 1
      FROM pg_rewrite r
      WHERE r.ev_class = v_reg
        AND r.rulename = t || '_no_update'
    );
    v_had_no_delete := EXISTS (
      SELECT 1
      FROM pg_rewrite r
      WHERE r.ev_class = v_reg
        AND r.rulename = t || '_no_delete'
    );
    IF v_had_no_update THEN
      EXECUTE format('DROP RULE %I ON %I', t || '_no_update', t);
    END IF;
    IF v_had_no_delete THEN
      EXECUTE format('DROP RULE %I ON %I', t || '_no_delete', t);
    END IF;

    IF t = 'payroll_audit_logs' THEN
      v_ts_expr := 'to_char(x.created_at, ''YYYY-MM-DD"T"HH24:MI:SS.US'')';
    ELSE
      v_ts_expr := 'to_char(x.created_at AT TIME ZONE ''UTC'', ''YYYY-MM-DD"T"HH24:MI:SS.US"Z"'')';
    END IF;

    FOR rec_org IN EXECUTE format(
      'SELECT DISTINCT organization_id FROM %I', t
    ) LOOP
      v_org  := rec_org.organization_id;
      v_prev := NULL;

      FOR rec_row IN EXECUTE format(
        'SELECT id FROM %I
         WHERE organization_id IS NOT DISTINCT FROM $1
         ORDER BY id ASC',
        t
      ) USING v_org LOOP
        EXECUTE format(
          'UPDATE %I SET prev_hash = $1 WHERE id = $2',
          t
        ) USING v_prev, rec_row.id;

        EXECUTE format(
          'SELECT ((to_jsonb(x) - ''hash'') ||
                   jsonb_build_object(''created_at'', %s))::text
           FROM %I x
           WHERE x.id = $1',
          v_ts_expr, t
        ) INTO v_payload USING rec_row.id;

        v_hash := audit_chain_payload_hash(v_payload::jsonb);

        EXECUTE format(
          'UPDATE %I SET hash = $1 WHERE id = $2',
          t
        ) USING v_hash, rec_row.id;

        v_prev := v_hash;
      END LOOP;
    END LOOP;

    IF v_had_no_update THEN
      EXECUTE format(
        'CREATE RULE %I AS ON UPDATE TO %I DO INSTEAD NOTHING',
        t || '_no_update', t
      );
    END IF;
    IF v_had_no_delete THEN
      EXECUTE format(
        'CREATE RULE %I AS ON DELETE TO %I DO INSTEAD NOTHING',
        t || '_no_delete', t
      );
    END IF;

    IF v_had_trigger THEN
      EXECUTE format('ALTER TABLE %s ENABLE TRIGGER %I', v_reg, t || '_append_only');
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Lookup indexes for the per-organization chain tail (ORDER BY id DESC)
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_audit_logs_chain
  ON audit_logs (organization_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_log_chain
  ON admin_audit_log (organization_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_payroll_audit_logs_chain
  ON payroll_audit_logs (organization_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_org_audit_log_chain
  ON org_audit_log (organization_id, id DESC);

-- ---------------------------------------------------------------------------
-- 5. Serialise id assignment with the per-org advisory lock.
--    SERIAL/BIGSERIAL evaluates nextval() before BEFORE INSERT triggers run,
--    which could let concurrent transactions grab ids in a different order
--    than they acquire the chain lock. Dropping the column defaults and
--    assigning the id inside the trigger keeps id order == chain order.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t     TEXT;
  v_reg REGCLASS;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_logs',
    'admin_audit_log',
    'payroll_audit_logs',
    'org_audit_log'
  ]
  LOOP
    v_reg := to_regclass(format('%I.%I', current_schema(), t));
    IF v_reg IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %s ALTER COLUMN id DROP DEFAULT', v_reg);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 6. BEFORE INSERT trigger: stamp prev_hash + hash atomically per org chain
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_audit_chain_hash() RETURNS TRIGGER AS $$
DECLARE
  v_prev    VARCHAR(64);
  v_payload JSONB;
BEGIN
  -- Serialise appends for this table + organization until transaction end.
  PERFORM pg_advisory_xact_lock(
    hashtext('audit_hash_chain'),
    hashtext(
      TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME || ':' ||
      COALESCE(NEW.organization_id::text, '<global>')
    )
  );

  IF NEW.id IS NULL THEN
    NEW.id := nextval(
      pg_get_serial_sequence(
        format('%I.%I', TG_TABLE_SCHEMA, TG_TABLE_NAME),
        'id'
      )
    );
  END IF;

  EXECUTE format(
    'SELECT hash
       FROM %I.%I
      WHERE organization_id IS NOT DISTINCT FROM $1
        AND hash IS NOT NULL
      ORDER BY id DESC
      LIMIT 1',
    TG_TABLE_SCHEMA, TG_TABLE_NAME
  ) INTO v_prev USING NEW.organization_id;

  NEW.prev_hash := v_prev;

  v_payload := to_jsonb(NEW) - 'hash';
  IF TG_ARGV[0] = 'timestamp' THEN
    v_payload := jsonb_set(
      v_payload,
      '{created_at}',
      to_jsonb(to_char(NEW.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US'))
    );
  ELSE
    v_payload := jsonb_set(
      v_payload,
      '{created_at}',
      to_jsonb(to_char(NEW.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
    );
  END IF;

  NEW.hash := audit_chain_payload_hash(v_payload);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION set_audit_chain_hash() IS
  'BEFORE INSERT trigger that links each audit row into its organization hash chain.';

DROP TRIGGER IF EXISTS audit_chain_hash ON audit_logs;
CREATE TRIGGER audit_chain_hash
  BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION set_audit_chain_hash('timestamptz');

DROP TRIGGER IF EXISTS audit_chain_hash ON admin_audit_log;
CREATE TRIGGER audit_chain_hash
  BEFORE INSERT ON admin_audit_log
  FOR EACH ROW EXECUTE FUNCTION set_audit_chain_hash('timestamptz');

DROP TRIGGER IF EXISTS audit_chain_hash ON payroll_audit_logs;
CREATE TRIGGER audit_chain_hash
  BEFORE INSERT ON payroll_audit_logs
  FOR EACH ROW EXECUTE FUNCTION set_audit_chain_hash('timestamp');

DROP TRIGGER IF EXISTS audit_chain_hash ON org_audit_log;
CREATE TRIGGER audit_chain_hash
  BEFORE INSERT ON org_audit_log
  FOR EACH ROW EXECUTE FUNCTION set_audit_chain_hash('timestamptz');

COMMENT ON TABLE audit_logs IS
  'Append-only, tamper-evident ledger of every auditable event in the system. '
  'Rows carry prev_hash/hash forming a SHA-256 hash chain per organization.';

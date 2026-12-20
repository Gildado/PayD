-- Rollback for 063_audit_log_hash_chain.sql
DO $$
DECLARE
  t     TEXT;
  v_reg REGCLASS;
  v_seq TEXT;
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

    EXECUTE format('DROP TRIGGER IF EXISTS audit_chain_hash ON %s', v_reg);

    -- Restore the original SERIAL/BIGSERIAL default removed by the migration.
    v_seq := pg_get_serial_sequence(v_reg::text, 'id');
    IF v_seq IS NOT NULL THEN
      EXECUTE format(
        'ALTER TABLE %s ALTER COLUMN id SET DEFAULT nextval(%L::regclass)',
        v_reg, v_seq
      );
    END IF;

    EXECUTE format('DROP INDEX IF EXISTS idx_%I_chain', t);
    EXECUTE format('ALTER TABLE %s DROP COLUMN IF EXISTS hash', v_reg);
    EXECUTE format('ALTER TABLE %s DROP COLUMN IF EXISTS prev_hash', v_reg);
  END LOOP;
END $$;

DROP FUNCTION IF EXISTS set_audit_chain_hash();
DROP FUNCTION IF EXISTS audit_chain_payload_hash(JSONB);

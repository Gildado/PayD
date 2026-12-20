-- Rollback for Migration 055: Bonus Approval Workflow

-- 1. Restore payroll audit action constraint without approval actions
ALTER TABLE payroll_audit_logs DROP CONSTRAINT IF EXISTS payroll_audit_logs_action_check;

ALTER TABLE payroll_audit_logs
  ADD CONSTRAINT payroll_audit_logs_action_check
    CHECK (action IN (
      'run_created',
      'run_status_changed',
      'item_added',
      'item_deleted',
      'item_status_changed',
      'transaction_submitted',
      'transaction_succeeded',
      'transaction_failed'
    ));

-- 2. Remove seeded bonus approval settings
DELETE FROM tenant_configurations
WHERE config_key = 'bonus_approval_settings';

-- 3. Remove approval workflow columns from payroll_items
DROP INDEX IF EXISTS idx_payroll_items_pending_approval;

ALTER TABLE payroll_items DROP COLUMN IF EXISTS rejection_reason;
ALTER TABLE payroll_items DROP COLUMN IF EXISTS approval_reviewed_by_email;
ALTER TABLE payroll_items DROP COLUMN IF EXISTS approval_reviewed_by;
ALTER TABLE payroll_items DROP COLUMN IF EXISTS approval_reviewed_at;
ALTER TABLE payroll_items DROP COLUMN IF EXISTS approval_requested_at;
ALTER TABLE payroll_items DROP CONSTRAINT IF EXISTS payroll_items_approval_status_check;
ALTER TABLE payroll_items DROP COLUMN IF EXISTS approval_status;

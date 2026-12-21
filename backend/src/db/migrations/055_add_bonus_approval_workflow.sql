-- =============================================================================
-- Migration 055: Bonus Approval Workflow
-- Purpose : Add per-organization thresholds above which bonus payments enter a
--           pending-approval state before payroll execution, plus audit actions
--           for bonus approval / rejection decisions.
-- =============================================================================

-- 1. Per-item approval workflow state
ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'not_required';

ALTER TABLE payroll_items
  DROP CONSTRAINT IF EXISTS payroll_items_approval_status_check;

ALTER TABLE payroll_items
  ADD CONSTRAINT payroll_items_approval_status_check
    CHECK (approval_status IN ('not_required', 'pending_approval', 'approved', 'rejected'));

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS approval_requested_at TIMESTAMP;

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP;

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS approval_reviewed_by VARCHAR(255);

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS approval_reviewed_by_email VARCHAR(255);

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- Queue lookup for pending approvals scoped to a payroll run
CREATE INDEX IF NOT EXISTS idx_payroll_items_pending_approval
  ON payroll_items (payroll_run_id)
  WHERE approval_status = 'pending_approval';

COMMENT ON COLUMN payroll_items.approval_status IS
  'Bonus approval workflow state: not_required, pending_approval, approved, rejected.';
COMMENT ON COLUMN payroll_items.approval_requested_at IS
  'Timestamp when the bonus entered the pending_approval state.';
COMMENT ON COLUMN payroll_items.approval_reviewed_at IS
  'Timestamp when an approver approved or rejected the bonus.';
COMMENT ON COLUMN payroll_items.approval_reviewed_by IS
  'Actor id of the approver who approved or rejected the bonus.';
COMMENT ON COLUMN payroll_items.approval_reviewed_by_email IS
  'Email of the approver who approved or rejected the bonus.';
COMMENT ON COLUMN payroll_items.rejection_reason IS
  'Reason supplied when a pending bonus is rejected.';

-- 2. Extend payroll audit actions with approval / rejection entries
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
      'transaction_failed',
      'bonus_approved',
      'bonus_rejected'
    ));

-- 3. Seed per-organization settings; threshold NULL keeps the workflow inactive
INSERT INTO tenant_configurations (organization_id, config_key, config_value, description)
SELECT
  id,
  'bonus_approval_settings',
  '{"enabled": true, "threshold": null, "approverEmails": []}'::jsonb,
  'Per-organization bonus approval threshold and approver notification settings'
FROM organizations
ON CONFLICT (organization_id, config_key) DO NOTHING;

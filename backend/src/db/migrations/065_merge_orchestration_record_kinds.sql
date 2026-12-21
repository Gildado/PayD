-- Merge kinds introduced by both historical 062 migrations. The latter migration
-- replaced rather than extended the earlier CHECK constraint on some databases.
ALTER TABLE orchestration_records
  DROP CONSTRAINT IF EXISTS orchestration_records_kind_check;

ALTER TABLE orchestration_records
  ADD CONSTRAINT orchestration_records_kind_check CHECK (
    kind IN (
      'freeze-appeal',
      'contributor-reward',
      'payroll-approval',
      'payroll-audit-rollback',
      'anchor-cashout',
      'bulk-payment-status',
      'contract-upgrade-proposal',
      'revenue-split-distribution',
      'revenue-split-recipients',
      'vesting-release-notification',
      'workflow-notification-delivery'
    )
  );
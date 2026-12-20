-- Migration 063: Add effective date ranges to tax rules.
-- Historical payroll runs must be recomputed with the tax rule version that
-- was in force on the pay date. Ranges are inclusive on both ends; a NULL
-- effective_to means the rule is open-ended.

ALTER TABLE tax_rules ADD COLUMN IF NOT EXISTS effective_from DATE;
ALTER TABLE tax_rules ADD COLUMN IF NOT EXISTS effective_to DATE;

-- Backfill existing rules. Each existing rule becomes effective from its
-- creation date and open-ended. If multiple rules share the same
-- organization + name, treat them as successive versions so their ranges do
-- not overlap: the newest starts latest and older versions end the day before
-- the next version starts. Same-day duplicates are staggered backwards.
WITH staged AS (
  SELECT
    id,
    organization_id,
    name,
    COALESCE(created_at::date, CURRENT_DATE)
      - (
          ROW_NUMBER() OVER (
            PARTITION BY organization_id, name, COALESCE(created_at::date, CURRENT_DATE)
            ORDER BY created_at DESC, id DESC
          ) - 1
        ) AS new_from
  FROM tax_rules
),
ordered AS (
  SELECT
    id,
    new_from,
    LEAD(new_from) OVER (
      PARTITION BY organization_id, name
      ORDER BY new_from, id
    ) AS next_from
  FROM staged
)
UPDATE tax_rules tr
SET effective_from = o.new_from,
    effective_to = CASE
      WHEN o.next_from IS NULL THEN NULL
      ELSE o.next_from - 1
    END
FROM ordered o
WHERE tr.id = o.id;

-- Any rows inserted concurrently without dates (defensive) default to today.
UPDATE tax_rules SET effective_from = CURRENT_DATE WHERE effective_from IS NULL;

ALTER TABLE tax_rules ALTER COLUMN effective_from SET DEFAULT CURRENT_DATE;
ALTER TABLE tax_rules ALTER COLUMN effective_from SET NOT NULL;

ALTER TABLE tax_rules DROP CONSTRAINT IF EXISTS tax_rules_effective_range_check;
ALTER TABLE tax_rules
  ADD CONSTRAINT tax_rules_effective_range_check
  CHECK (effective_to IS NULL OR effective_to >= effective_from);

-- Reject overlapping effective ranges for the same rule (organization + name).
-- Different rule names (e.g. federal tax and state tax) may legitimately
-- overlap because they are applied together for the same pay date.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE tax_rules DROP CONSTRAINT IF EXISTS tax_rules_no_overlapping_effective_ranges;
ALTER TABLE tax_rules
  ADD CONSTRAINT tax_rules_no_overlapping_effective_ranges
  EXCLUDE USING gist (
    organization_id WITH =,
    name WITH =,
    (daterange(effective_from, effective_to + 1, '[)')) WITH &&
  );

-- Supports pay-date rule selection.
CREATE INDEX IF NOT EXISTS idx_tax_rules_org_name_effective
  ON tax_rules (organization_id, name, effective_from, effective_to);

-- Track the pay date on recorded deductions so historical reports can be
-- tied back to the pay date and the rule version used at that time.
ALTER TABLE tax_reports ADD COLUMN IF NOT EXISTS pay_date DATE;
UPDATE tax_reports
SET pay_date = COALESCE(period_start, generated_at::date)
WHERE pay_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_tax_reports_org_pay_date
  ON tax_reports (organization_id, pay_date);

COMMENT ON COLUMN tax_rules.effective_from
  IS 'First pay date (inclusive) for which this rule version applies.';
COMMENT ON COLUMN tax_rules.effective_to
  IS 'Last pay date (inclusive) for which this rule version applies. NULL means open-ended.';
COMMENT ON COLUMN tax_reports.pay_date
  IS 'Pay date used to select the tax rule version for this deduction.';

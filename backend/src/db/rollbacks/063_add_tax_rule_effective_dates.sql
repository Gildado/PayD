-- Rollback: 063_add_tax_rule_effective_dates
DROP INDEX IF EXISTS idx_tax_reports_org_pay_date;
ALTER TABLE tax_reports DROP COLUMN IF EXISTS pay_date;

DROP INDEX IF EXISTS idx_tax_rules_org_name_effective;
ALTER TABLE tax_rules DROP CONSTRAINT IF EXISTS tax_rules_no_overlapping_effective_ranges;
ALTER TABLE tax_rules DROP CONSTRAINT IF EXISTS tax_rules_effective_range_check;
ALTER TABLE tax_rules DROP COLUMN IF EXISTS effective_to;
ALTER TABLE tax_rules DROP COLUMN IF EXISTS effective_from;

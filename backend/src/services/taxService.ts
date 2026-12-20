import { Pool } from 'pg';
import pool from '../config/database.js';

export interface TaxRule {
  id: number;
  organization_id: number;
  name: string;
  type: 'percentage' | 'fixed';
  value: number;
  description: string | null;
  is_active: boolean;
  priority: number;
  effective_from: Date | string;
  effective_to: Date | string | null;
  created_at: Date;
  updated_at: Date;
}

export interface CreateTaxRuleInput {
  organization_id: number;
  name: string;
  type: 'percentage' | 'fixed';
  value: number;
  description?: string;
  priority?: number;
  effective_from?: string | Date;
  effective_to?: string | Date | null;
}

export interface UpdateTaxRuleInput {
  name?: string;
  type?: 'percentage' | 'fixed';
  value?: number;
  description?: string;
  is_active?: boolean;
  priority?: number;
  effective_from?: string | Date;
  effective_to?: string | Date | null;
}

export interface TaxDeduction {
  rule_id: number;
  rule_name: string;
  type: 'percentage' | 'fixed';
  rule_value: number;
  deducted_amount: number;
  effective_from?: Date | string | null;
  effective_to?: Date | string | null;
}

export interface DeductionResult {
  gross_amount: number;
  deductions: TaxDeduction[];
  total_tax: number;
  net_amount: number;
  pay_date: string;
}

export interface TaxReportEntry {
  rule_name: string;
  rule_type: string;
  rule_value: number;
  total_gross: number;
  total_tax: number;
  total_net: number;
  transaction_count: number;
}

export interface TaxReport {
  organization_id: number;
  period_start: string;
  period_end: string;
  entries: TaxReportEntry[];
  summary: {
    total_gross: number;
    total_tax: number;
    total_net: number;
  };
}

export class TaxRuleValidationError extends Error {
  readonly code = 'TAX_RULE_VALIDATION';
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = 'TaxRuleValidationError';
  }
}

export class TaxRuleOverlapError extends Error {
  readonly code = 'TAX_RULE_OVERLAP';
  readonly status = 409;

  constructor(message = 'Tax rule effective dates overlap an existing rule with the same name') {
    super(message);
    this.name = 'TaxRuleOverlapError';
  }
}

/**
 * Normalize a date-like value to a `YYYY-MM-DD` string suitable for a Postgres
 * DATE column. Returns null for null/undefined input. Throws a validation
 * error for malformed or impossible dates.
 */
export function normalizeEffectiveDate(
  value: string | Date | null | undefined,
  fieldName = 'effective date'
): string | null {
  if (value === undefined || value === null) return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new TaxRuleValidationError(`Invalid ${fieldName}`);
    }
    return value.toISOString().slice(0, 10);
  }

  const raw = String(value).trim();
  if (!raw) return null;

  const match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/);
  if (!match) {
    throw new TaxRuleValidationError(`Invalid ${fieldName}: expected YYYY-MM-DD`);
  }

  const dateOnly = match[1] as string;
  const parsed = new Date(`${dateOnly}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateOnly) {
    throw new TaxRuleValidationError(`Invalid ${fieldName}: ${String(value)}`);
  }

  return dateOnly;
}

function todayDateOnly(): string {
  return new Date().toISOString().slice(0, 10);
}

function isOverlapDatabaseError(error: any): boolean {
  return error?.code === '23P01' || error?.code === 'TAX_RULE_OVERLAP';
}

function isCheckConstraintError(error: any): boolean {
  return error?.code === '23514';
}

export class TaxService {
  private pool: Pool;

  constructor(poolInstance: Pool = pool) {
    this.pool = poolInstance;
  }

  /**
   * Create a new tax rule for an organization.
   * Rejects effective ranges that overlap another rule with the same
   * organization and name.
   */
  async createRule(input: CreateTaxRuleInput): Promise<TaxRule> {
    const { organization_id, name, type, value, description, priority } = input;

    const hasExplicitEffectiveDates =
      input.effective_from !== undefined || input.effective_to !== undefined;
    const effectiveFrom = hasExplicitEffectiveDates
      ? normalizeEffectiveDate(input.effective_from, 'effective_from') ?? todayDateOnly()
      : null;
    const effectiveTo = hasExplicitEffectiveDates
      ? normalizeEffectiveDate(input.effective_to, 'effective_to')
      : null;

    if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) {
      throw new TaxRuleValidationError('effective_to must be on or after effective_from');
    }

    try {
      let result;
      if (!hasExplicitEffectiveDates) {
        // Preserve the legacy parameter shape while checking overlap against
        // the default open-ended range starting today.
        result = await this.pool.query(
          `INSERT INTO tax_rules (organization_id, name, type, value, description, priority)
           SELECT $1, $2, $3, $4, $5, $6
           WHERE NOT EXISTS (
             SELECT 1 FROM tax_rules existing
             WHERE existing.organization_id = $1
               AND existing.name = $2
               AND daterange(existing.effective_from, existing.effective_to + 1, '[)')
                   && daterange(CURRENT_DATE, NULL::date, '[)')
           )
           RETURNING *`,
          [organization_id, name, type, value, description || null, priority ?? 0]
        );
      } else {
        result = await this.pool.query(
          `INSERT INTO tax_rules
             (organization_id, name, type, value, description, priority, effective_from, effective_to)
           SELECT $1, $2, $3, $4, $5, $6, $7::date, $8::date
           WHERE NOT EXISTS (
             SELECT 1 FROM tax_rules existing
             WHERE existing.organization_id = $1
               AND existing.name = $2
               AND daterange(existing.effective_from, existing.effective_to + 1, '[)')
                   && daterange($7::date, $8::date + 1, '[)')
           )
           RETURNING *`,
          [
            organization_id,
            name,
            type,
            value,
            description || null,
            priority ?? 0,
            effectiveFrom,
            effectiveTo,
          ]
        );
      }

      if (!result.rows[0]) {
        throw new TaxRuleOverlapError();
      }

      return result.rows[0];
    } catch (error: any) {
      if (error instanceof TaxRuleOverlapError) throw error;
      if (isOverlapDatabaseError(error)) throw new TaxRuleOverlapError();
      if (isCheckConstraintError(error)) throw new TaxRuleValidationError(error.message);
      throw error;
    }
  }

  /**
   * Retrieve tax rules for an organization, ordered by priority.
   * When payDate is provided, only rules whose effective range contains that
   * pay date are returned.
   */
  async getRules(
    organizationId: number,
    includeInactive = false,
    payDate?: string | Date | null
  ): Promise<TaxRule[]> {
    const params: any[] = [organizationId];
    let query = 'SELECT * FROM tax_rules WHERE organization_id = $1';

    if (!includeInactive) {
      query += ' AND is_active = TRUE';
    }

    if (payDate !== undefined && payDate !== null) {
      const normalizedPayDate = normalizeEffectiveDate(payDate, 'pay_date');
      params.push(normalizedPayDate);
      query +=
        ` AND effective_from <= $${params.length}::date` +
        ` AND (effective_to IS NULL OR effective_to >= $${params.length}::date)`;
    }

    query += ' ORDER BY priority ASC, created_at ASC';

    const result = await this.pool.query(query, params);
    return result.rows;
  }

  /**
   * Retrieve active tax rules in force on a specific pay date.
   */
  async getRulesForPayDate(
    organizationId: number,
    payDate: string | Date,
    includeInactive = false
  ): Promise<TaxRule[]> {
    return this.getRules(organizationId, includeInactive, payDate);
  }

  /**
   * Alias for getRulesForPayDate for callers that use "effective" or "date" wording.
   */
  async getEffectiveRules(
    organizationId: number,
    payDate: string | Date,
    includeInactive = false
  ): Promise<TaxRule[]> {
    return this.getRulesForPayDate(organizationId, payDate, includeInactive);
  }

  /**
   * Alias for getRulesForPayDate.
   */
  async getRulesForDate(
    organizationId: number,
    payDate: string | Date,
    includeInactive = false
  ): Promise<TaxRule[]> {
    return this.getRulesForPayDate(organizationId, payDate, includeInactive);
  }

  /**
   * Fetch a single tax rule by primary key
   */
  async getRuleById(ruleId: number): Promise<TaxRule | null> {
    const result = await this.pool.query(`SELECT * FROM tax_rules WHERE id = $1`, [ruleId]);
    return result.rows[0] || null;
  }

  /**
   * Update an existing tax rule. Rejects updates that would produce an
   * effective range overlapping another rule with the same org + name.
   */
  async updateRule(ruleId: number, updates: UpdateTaxRuleInput): Promise<TaxRule | null> {
    const hasEffectiveFrom = updates.effective_from !== undefined;
    const hasEffectiveTo = updates.effective_to !== undefined;

    const normalizedFrom = hasEffectiveFrom
      ? normalizeEffectiveDate(updates.effective_from, 'effective_from')
      : undefined;
    const normalizedTo = hasEffectiveTo
      ? normalizeEffectiveDate(updates.effective_to, 'effective_to')
      : undefined;

    if (hasEffectiveFrom && !normalizedFrom) {
      throw new TaxRuleValidationError('effective_from cannot be null');
    }

    if (
      hasEffectiveFrom &&
      hasEffectiveTo &&
      normalizedFrom &&
      normalizedTo &&
      normalizedTo < normalizedFrom
    ) {
      throw new TaxRuleValidationError('effective_to must be on or after effective_from');
    }

    // When only one boundary is supplied, compare it against the stored other
    // boundary before issuing the update.
    if (hasEffectiveFrom !== hasEffectiveTo) {
      const current = await this.getRuleById(ruleId);
      if (!current) return null;
      const currentFrom =
        normalizeEffectiveDate(current.effective_from, 'effective_from') ?? todayDateOnly();
      const currentTo = normalizeEffectiveDate(current.effective_to, 'effective_to');
      const nextFrom = hasEffectiveFrom ? (normalizedFrom as string) : currentFrom;
      const nextTo = hasEffectiveTo ? normalizedTo : currentTo;
      if (nextTo && nextTo < nextFrom) {
        throw new TaxRuleValidationError('effective_to must be on or after effective_from');
      }
    }

    const fields: string[] = [];
    const values: any[] = [];
    let paramIndex = 1;

    let targetNameExpr = 'tr.name';
    let targetFromExpr = 'tr.effective_from';
    let targetToExpr = 'tr.effective_to';

    if (updates.name !== undefined) {
      const placeholder = `$${paramIndex++}`;
      fields.push(`name = ${placeholder}`);
      values.push(updates.name);
      targetNameExpr = placeholder;
    }
    if (updates.type !== undefined) {
      fields.push(`type = $${paramIndex++}`);
      values.push(updates.type);
    }
    if (updates.value !== undefined) {
      fields.push(`value = $${paramIndex++}`);
      values.push(updates.value);
    }
    if (updates.description !== undefined) {
      fields.push(`description = $${paramIndex++}`);
      values.push(updates.description);
    }
    if (updates.is_active !== undefined) {
      fields.push(`is_active = $${paramIndex++}`);
      values.push(updates.is_active);
    }
    if (updates.priority !== undefined) {
      fields.push(`priority = $${paramIndex++}`);
      values.push(updates.priority);
    }
    if (hasEffectiveFrom) {
      const placeholder = `$${paramIndex++}`;
      fields.push(`effective_from = ${placeholder}::date`);
      values.push(normalizedFrom);
      targetFromExpr = `${placeholder}::date`;
    }
    if (hasEffectiveTo) {
      const placeholder = `$${paramIndex++}`;
      fields.push(`effective_to = ${placeholder}::date`);
      values.push(normalizedTo);
      targetToExpr = `${placeholder}::date`;
    }

    if (fields.length === 0) return null;

    const idPlaceholder = `$${paramIndex}`;
    values.push(ruleId);

    try {
      const result = await this.pool.query(
        `UPDATE tax_rules tr
         SET ${fields.join(', ')}
         WHERE tr.id = ${idPlaceholder}
           AND NOT EXISTS (
             SELECT 1 FROM tax_rules other
             WHERE other.id <> tr.id
               AND other.organization_id = tr.organization_id
               AND other.name = ${targetNameExpr}
               AND daterange(other.effective_from, other.effective_to + 1, '[)')
                   && daterange(${targetFromExpr}, ${targetToExpr} + 1, '[)')
           )
         RETURNING tr.*`,
        values
      );

      if (result.rows[0]) {
        return result.rows[0];
      }

      // Distinguish "not found" from "blocked by an overlapping rule".
      const existing = await this.pool.query(`SELECT * FROM tax_rules WHERE id = $1`, [ruleId]);
      if (!existing?.rows?.[0]) return null;
      throw new TaxRuleOverlapError();
    } catch (error: any) {
      if (error instanceof TaxRuleOverlapError) throw error;
      if (isOverlapDatabaseError(error)) throw new TaxRuleOverlapError();
      if (isCheckConstraintError(error)) throw new TaxRuleValidationError(error.message);
      throw error;
    }
  }

  /**
   * Soft-delete a tax rule by deactivating it
   */
  async deleteRule(ruleId: number): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE tax_rules SET is_active = FALSE WHERE id = $1 RETURNING id`,
      [ruleId]
    );

    return result.rowCount !== null && result.rowCount > 0;
  }

  /**
   * Calculate all tax deductions for a given gross amount using the
   * organization's rules in force on the pay date. Rules are applied in
   * priority order (ascending). Defaults to today's date when payDate is not
   * supplied.
   */
  async calculateDeductions(
    organizationId: number,
    grossAmount: number,
    payDate?: string | Date
  ): Promise<DeductionResult> {
    const normalizedPayDate = normalizeEffectiveDate(payDate ?? new Date(), 'pay_date')!;
    const rules = await this.getRules(organizationId, false, normalizedPayDate);
    const deductions: TaxDeduction[] = [];
    let totalTax = 0;

    for (const rule of rules) {
      let deductedAmount = 0;

      if (rule.type === 'percentage') {
        deductedAmount = parseFloat((grossAmount * (Number(rule.value) / 100)).toFixed(7));
      } else if (rule.type === 'fixed') {
        deductedAmount = parseFloat(Number(rule.value).toFixed(7));
      }

      deductions.push({
        rule_id: rule.id,
        rule_name: rule.name,
        type: rule.type,
        rule_value: Number(rule.value),
        deducted_amount: deductedAmount,
        effective_from: rule.effective_from ?? null,
        effective_to: rule.effective_to ?? null,
      });

      totalTax += deductedAmount;
    }

    const netAmount = parseFloat((grossAmount - totalTax).toFixed(7));

    return {
      gross_amount: grossAmount,
      deductions,
      total_tax: parseFloat(totalTax.toFixed(7)),
      net_amount: Math.max(0, netAmount),
      pay_date: normalizedPayDate,
    };
  }

  /**
   * Record a tax deduction in the tax_reports table
   */
  async recordDeduction(
    organizationId: number,
    employeeId: number | null,
    transactionId: number | null,
    taxRuleId: number,
    grossAmount: number,
    taxAmount: number,
    netAmount: number,
    periodStart?: string,
    periodEnd?: string,
    payDate?: string | Date
  ): Promise<void> {
    const normalizedPayDate = normalizeEffectiveDate(payDate, 'pay_date');
    await this.pool.query(
      `INSERT INTO tax_reports
       (organization_id, employee_id, transaction_id, tax_rule_id, gross_amount, tax_amount, net_amount, period_start, period_end, pay_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::date)`,
      [
        organizationId,
        employeeId,
        transactionId,
        taxRuleId,
        grossAmount,
        taxAmount,
        netAmount,
        periodStart || null,
        periodEnd || null,
        normalizedPayDate,
      ]
    );
  }

  /**
   * Generate a compliance tax report for an organization over a given period
   */
  async generateReport(
    organizationId: number,
    periodStart: string,
    periodEnd: string
  ): Promise<TaxReport> {
    const result = await this.pool.query(
      `SELECT
         tr.name AS rule_name,
         tr.type AS rule_type,
         tr.value AS rule_value,
         COALESCE(SUM(trp.gross_amount), 0) AS total_gross,
         COALESCE(SUM(trp.tax_amount), 0) AS total_tax,
         COALESCE(SUM(trp.net_amount), 0) AS total_net,
         COUNT(trp.id) AS transaction_count
       FROM tax_rules tr
       LEFT JOIN tax_reports trp
         ON tr.id = trp.tax_rule_id
         AND COALESCE(trp.pay_date, trp.generated_at::date) >= $2::date
         AND COALESCE(trp.pay_date, trp.generated_at::date) <= $3::date
       WHERE tr.organization_id = $1
       GROUP BY tr.id, tr.name, tr.type, tr.value
       ORDER BY tr.priority ASC`,
      [organizationId, periodStart, periodEnd]
    );

    const entries: TaxReportEntry[] = result.rows.map((row: any) => ({
      rule_name: row.rule_name,
      rule_type: row.rule_type,
      rule_value: parseFloat(row.rule_value),
      total_gross: parseFloat(row.total_gross),
      total_tax: parseFloat(row.total_tax),
      total_net: parseFloat(row.total_net),
      transaction_count: parseInt(row.transaction_count, 10),
    }));

    const summary = entries.reduce(
      (acc, entry) => ({
        total_gross: acc.total_gross + entry.total_gross,
        total_tax: acc.total_tax + entry.total_tax,
        total_net: acc.total_net + entry.total_net,
      }),
      { total_gross: 0, total_tax: 0, total_net: 0 }
    );

    return {
      organization_id: organizationId,
      period_start: periodStart,
      period_end: periodEnd,
      entries,
      summary,
    };
  }
}

export default new TaxService();

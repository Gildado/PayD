import { Request, Response } from 'express';
import { z } from 'zod';
import { TaxService } from '../services/taxService.js';
import logger from '../utils/logger.js';

const taxService = new TaxService();

const DATE_ONLY_PATTERN = /^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/;

/** Validate/normalize an API date field to YYYY-MM-DD. */
function normalizeDateInput(value: unknown, fieldName: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new Error(`Invalid ${fieldName}: expected YYYY-MM-DD`);
  }
  const match = value.trim().match(DATE_ONLY_PATTERN);
  if (!match) {
    throw new Error(`Invalid ${fieldName}: expected YYYY-MM-DD`);
  }
  const dateOnly = match[1] as string;
  const parsed = new Date(`${dateOnly}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateOnly) {
    throw new Error(`Invalid ${fieldName}: ${value}`);
  }
  return dateOnly;
}

function isOverlapError(error: any): boolean {
  return (
    error?.name === 'TaxRuleOverlapError' ||
    error?.code === 'TAX_RULE_OVERLAP' ||
    error?.code === '23P01'
  );
}

function isValidationError(error: any): boolean {
  return (
    error?.name === 'TaxRuleValidationError' ||
    error?.code === 'TAX_RULE_VALIDATION' ||
    error?.code === '23514'
  );
}

export class TaxController {
  /**
   * POST /api/taxes/rules
   * Create a new tax rule for an organization
   */
  static async createRule(req: Request, res: Response) {
    const {
      organization_id,
      name,
      type,
      value,
      description,
      priority,
      effective_from,
      effective_to,
      effectiveFrom,
      effectiveTo,
    } = req.body;

    if (!organization_id || !name || !type || value === undefined) {
      return res
        .status(400)
        .json({ error: 'Missing required fields: organization_id, name, type, value' });
    }

    const parsed = createTaxRuleSchema.safeParse(body);
    if (!parsed.success) return validationError(res, parsed.error);

    const dto = parsed.data;
    if (organizationMismatch(req, dto.organization_id)) {
      return res.status(403).json({ error: 'Access denied: Organization mismatch' });
    }

    const rawFrom = effective_from !== undefined ? effective_from : effectiveFrom;
    const rawTo = effective_to !== undefined ? effective_to : effectiveTo;

    let normalizedFrom: string | null | undefined;
    let normalizedTo: string | null | undefined;
    try {
      normalizedFrom =
        rawFrom === undefined ? undefined : normalizeDateInput(rawFrom, 'effective_from');
      normalizedTo = rawTo === undefined ? undefined : normalizeDateInput(rawTo, 'effective_to');
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }

    if (normalizedFrom && normalizedTo && normalizedTo < normalizedFrom) {
      return res.status(400).json({ error: 'effective_to must be on or after effective_from' });
    }

    try {
      const input: any = {
        organization_id,
        name,
        type,
        value,
        description,
        priority,
      };
      if (normalizedFrom !== undefined) input.effective_from = normalizedFrom;
      if (normalizedTo !== undefined) input.effective_to = normalizedTo;

      const rule = await taxService.createRule(input);

      res.status(201).json(rule);
    } catch (error: any) {
      console.error('Create tax rule error:', error);
      if (isOverlapError(error)) {
        return res.status(409).json({ error: error.message });
      }
      if (isValidationError(error)) {
        return res.status(400).json({ error: error.message });
      }
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * GET /api/taxes/rules
   * List all tax rules for an organization
   */
  static async getRules(req: Request, res: Response) {
    const { organizationId, includeInactive, payDate, pay_date } = req.query;

    if (!organizationId) {
      return res.status(400).json({ error: 'organizationId query parameter is required' });
    }

    try {
      const rawPayDate = payDate ?? pay_date;
      if (rawPayDate !== undefined) {
        let normalized: string | null;
        try {
          normalized = normalizeDateInput(rawPayDate, 'payDate');
        } catch (error: any) {
          return res.status(400).json({ error: error.message });
        }
        const rules = await taxService.getRules(
          Number(organizationId),
          includeInactive === 'true',
          normalized as string
        );
        return res.json({ data: rules, count: rules.length });
      }

      const rules = await taxService.getRules(Number(organizationId), includeInactive === 'true');

    const { organizationId, includeInactive } = parsed.data;
    if (organizationMismatch(req, organizationId)) {
      return res.status(403).json({ error: 'Access denied: Organization mismatch' });
    }

    try {
      const rules = await taxService.getRules(organizationId, includeInactive === 'true');
      res.json({ data: rules, count: rules.length });
    } catch (error: any) {
      console.error('Get tax rules error:', error);
      if (isValidationError(error)) {
        return res.status(400).json({ error: error.message });
      }
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * PUT /api/taxes/rules/:id
   * Update an existing tax rule
   */
  static async updateRule(req: Request, res: Response) {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'Rule ID is required' });
    }

    const parsed = updateTaxRuleSchema.safeParse(bodyRecord(req));
    if (!parsed.success) return validationError(res, parsed.error);
    const updates = parsed.data;

    const hasFromField =
      updates.effective_from !== undefined || updates.effectiveFrom !== undefined;
    const hasToField = updates.effective_to !== undefined || updates.effectiveTo !== undefined;

    let normalizedFrom: string | null | undefined;
    let normalizedTo: string | null | undefined;
    try {
      if (hasFromField) {
        const rawFrom =
          updates.effective_from !== undefined ? updates.effective_from : updates.effectiveFrom;
        normalizedFrom = normalizeDateInput(rawFrom, 'effective_from');
        if (normalizedFrom === null) {
          return res.status(400).json({ error: 'effective_from cannot be null' });
        }
      }
      if (hasToField) {
        const rawTo = updates.effective_to !== undefined ? updates.effective_to : updates.effectiveTo;
        normalizedTo = normalizeDateInput(rawTo, 'effective_to');
      }
    } catch (error: any) {
      return res.status(400).json({ error: error.message });
    }

    if (normalizedFrom && normalizedTo && normalizedTo < normalizedFrom) {
      return res.status(400).json({ error: 'effective_to must be on or after effective_from' });
    }

    try {
      // When type is changing, validate that the effective value is legal for
      // the new type. If value is not in this request, read the existing rule.
      if (updates.type) {
        let effectiveValue: number | undefined = updates.value;
        if (effectiveValue === undefined) {
          const current = await taxService.getRuleById(Number(id));
          if (!current) {
            return res.status(404).json({ error: 'Tax rule not found' });
          }
          effectiveValue = current.value;
        }
        if (updates.type === 'percentage' && effectiveValue > 100) {
          return res.status(400).json({
            error: `Value ${effectiveValue} is not valid for type "percentage". Percentage value must be between 0 and 100.`,
          });
        }
      }

      const sanitizedUpdates: any = { ...updates };
      if (hasFromField) {
        delete sanitizedUpdates.effectiveFrom;
        sanitizedUpdates.effective_from = normalizedFrom;
      }
      if (hasToField) {
        delete sanitizedUpdates.effectiveTo;
        sanitizedUpdates.effective_to = normalizedTo;
      }

      const rule = await taxService.updateRule(Number(id), sanitizedUpdates);

      if (!rule) {
        return res.status(404).json({ error: 'Tax rule not found' });
      }

      res.json(rule);
    } catch (error: any) {
      console.error('Update tax rule error:', error);
      if (isOverlapError(error)) {
        return res.status(409).json({ error: error.message });
      }
      if (isValidationError(error)) {
        return res.status(400).json({ error: error.message });
      }
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * DELETE /api/taxes/rules/:id
   * Soft-delete (deactivate) a tax rule
   */
  static async deleteRule(req: Request, res: Response) {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'Rule ID is required' });
    }

    try {
      const deleted = await taxService.deleteRule(Number(id));
      if (!deleted) {
        return res.status(404).json({ error: 'Tax rule not found' });
      }

      res.json({ message: 'Tax rule deactivated successfully' });
    } catch (error: any) {
      logger.error('Failed to delete tax rule', error);
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * POST /api/taxes/calculate
   * Calculate tax deductions for a given gross amount as of a pay date
   */
  static async calculateDeductions(req: Request, res: Response) {
    const { organization_id, gross_amount, pay_date, payDate } = req.body;

    if (!organization_id || gross_amount === undefined) {
      return res
        .status(400)
        .json({ error: 'Missing required fields: organization_id, gross_amount' });
    }

    const parsed = calculateDeductionsSchema.safeParse(body);
    if (!parsed.success) return validationError(res, parsed.error);

    const { organization_id, gross_amount } = parsed.data;
    if (organizationMismatch(req, organization_id)) {
      return res.status(403).json({ error: 'Access denied: Organization mismatch' });
    }

    const rawPayDate = pay_date !== undefined ? pay_date : payDate;
    let normalizedPayDate: string | undefined;
    if (rawPayDate !== undefined) {
      try {
        const parsed = normalizeDateInput(rawPayDate, 'pay_date');
        if (parsed === null) {
          return res.status(400).json({ error: 'pay_date cannot be null' });
        }
        normalizedPayDate = parsed;
      } catch (error: any) {
        return res.status(400).json({ error: error.message });
      }
    }

    try {
      const result =
        normalizedPayDate !== undefined
          ? await taxService.calculateDeductions(
              Number(organization_id),
              gross_amount,
              normalizedPayDate
            )
          : await taxService.calculateDeductions(Number(organization_id), gross_amount);
      res.json(result);
    } catch (error: any) {
      console.error('Calculate deductions error:', error);
      if (isValidationError(error)) {
        return res.status(400).json({ error: error.message });
      }
      res.status(500).json({ error: error.message });
    }
  }

  /**
   * GET /api/taxes/reports
   * Generate a compliance tax report for an organization over a given period
   */
  static async getReport(req: Request, res: Response) {
    const { organizationId, periodStart, periodEnd } = req.query;
    if (!organizationId || !periodStart || !periodEnd) {
      return res.status(400).json({
        error: 'Required query parameters: organizationId, periodStart, periodEnd',
      });
    }

    const parsed = taxReportQuerySchema.safeParse(req.query);
    if (!parsed.success) return validationError(res, parsed.error);

    const reportQuery = parsed.data;
    if (organizationMismatch(req, reportQuery.organizationId)) {
      return res.status(403).json({ error: 'Access denied: Organization mismatch' });
    }

    try {
      const report = await taxService.generateReport(
        reportQuery.organizationId,
        reportQuery.periodStart,
        reportQuery.periodEnd
      );
      res.json(report);
    } catch (error: any) {
      logger.error('Failed to generate tax report', error);
      res.status(500).json({ error: error.message });
    }
  }
}

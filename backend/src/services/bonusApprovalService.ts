import { pool } from '../config/database.js';
import { config } from '../config/env.js';
import logger from '../utils/logger.js';
import { BonusApprovalStatus } from '../types/bonus.js';
import tenantConfigService, { TenantConfigService } from './tenantConfigService.js';
import { NotificationConfigService } from './notificationConfigService.js';
import {
  EmailProviderFactory,
  EmailProviderType,
  EmailProviderConfig,
} from './email/emailProviderFactory.js';
import { IEmailProvider, EmailSendResult } from './email/emailProvider.interface.js';
import { PayrollAuditService, ActorType } from './payrollAuditService.js';
import {
  PayrollBonusService,
  PayrollRun,
  PayrollItem,
  PayrollItemWithEmployee,
  BonusType,
} from './payrollBonusService.js';

export const BONUS_APPROVAL_CONFIG_KEY = 'bonus_approval_settings';

export interface BonusApprovalSettings {
  /** Whether the approval workflow is active for the organization. */
  enabled: boolean;
  /** Bonuses strictly above this amount require approval. `null` disables the threshold. */
  threshold: number | string | null;
  /** Optional extra approver emails that may not have user accounts. */
  approverEmails: string[];
}

export interface BonusApprover {
  id?: number;
  email: string;
  name?: string | null;
}

export interface BonusApprovalActor {
  type?: ActorType;
  id?: string;
  email?: string;
}

export interface BonusApprovalContext {
  ipAddress?: string;
  userAgent?: string;
}

export interface ApproverNotificationResult {
  email: string;
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface BonusApprovalEmailInput {
  organizationId: number;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export type BonusApprovalEmailSender = (
  input: BonusApprovalEmailInput
) => Promise<EmailSendResult>;

export interface BonusApprovalServiceDeps {
  tenantConfig?: TenantConfigService;
  notificationConfigService?: NotificationConfigService;
  emailProviderFactory?: Pick<typeof EmailProviderFactory, 'create'>;
  emailSender?: BonusApprovalEmailSender;
}

export interface CreateBatchBonusItemInput {
  employee_id: number;
  amount: string;
  description?: string;
  metadata?: string;
  bonus_type?: BonusType;
  performance_score?: number;
}

export interface BonusApprovalDecisionResult {
  item: PayrollItem;
  auditLog: Awaited<ReturnType<typeof PayrollAuditService.log>>;
}

export class BonusApprovalError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'BonusApprovalError';
    this.statusCode = statusCode;
  }
}

const DECIMAL_PATTERN = /^\d+(\.\d+)?$/;
const SIGNED_DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ParsedDecimal {
  negative: boolean;
  whole: bigint;
  fraction: string;
}

/**
 * Parse a decimal string/number into exact whole and fractional components so
 * amounts can be compared without floating-point rounding errors.
 */
function parseDecimalAmount(value: string | number): ParsedDecimal {
  const raw = typeof value === 'number' ? value.toFixed(7) : value.trim();
  if (!SIGNED_DECIMAL_PATTERN.test(raw)) {
    throw new BonusApprovalError(`Invalid amount: ${String(value)}`, 400);
  }

  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart = '0', fractionPart = ''] = unsigned.split('.');

  return {
    negative,
    whole: BigInt(wholePart),
    fraction: fractionPart.replace(/0+$/, ''),
  };
}

/**
 * Compare two non-negative/negative decimal amounts exactly.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareDecimalAmounts(a: string | number, b: string | number): number {
  const left = parseDecimalAmount(a);
  const right = parseDecimalAmount(b);

  const leftZero = left.whole === 0n && left.fraction === '';
  const rightZero = right.whole === 0n && right.fraction === '';
  const leftNegative = left.negative && !leftZero;
  const rightNegative = right.negative && !rightZero;

  if (leftNegative !== rightNegative) {
    return leftNegative ? -1 : 1;
  }

  const sign = leftNegative ? -1 : 1;

  if (left.whole !== right.whole) {
    return (left.whole < right.whole ? -1 : 1) * sign;
  }

  const length = Math.max(left.fraction.length, right.fraction.length);
  const leftFraction = left.fraction.padEnd(length, '0');
  const rightFraction = right.fraction.padEnd(length, '0');

  if (leftFraction === rightFraction) return 0;
  return (leftFraction < rightFraction ? -1 : 1) * sign;
}

export function isValidThreshold(value: unknown): value is number | string {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0;
  }
  if (typeof value === 'string') {
    return DECIMAL_PATTERN.test(value.trim());
  }
  return false;
}

/**
 * A bonus requires approval only when the workflow is enabled, a threshold is
 * configured, and the amount is strictly greater than the threshold.
 * Amounts equal to the threshold do NOT require approval.
 */
export function requiresBonusApproval(
  amount: string | number,
  settings: BonusApprovalSettings
): boolean {
  if (!settings.enabled) return false;
  if (settings.threshold === null || settings.threshold === undefined || settings.threshold === '') {
    return false;
  }
  if (!isValidThreshold(settings.threshold)) return false;
  return compareDecimalAmounts(amount, settings.threshold) > 0;
}

export function normalizeBonusApprovalSettings(raw: unknown): BonusApprovalSettings {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { enabled: true, threshold: null, approverEmails: [] };
  }

  const record = value as Record<string, unknown>;
  const enabled = typeof record.enabled === 'boolean' ? record.enabled : true;
  const threshold = isValidThreshold(record.threshold)
    ? typeof record.threshold === 'string'
      ? record.threshold.trim()
      : record.threshold
    : null;

  const approverEmails = Array.isArray(record.approverEmails)
    ? Array.from(
        new Set(
          record.approverEmails
            .filter((email): email is string => typeof email === 'string')
            .map((email) => email.trim().toLowerCase())
            .filter((email) => EMAIL_PATTERN.test(email))
        )
      )
    : [];

  return { enabled, threshold, approverEmails };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class BonusApprovalService {
  private readonly tenantConfig: TenantConfigService;
  private readonly notificationConfigService: NotificationConfigService;
  private readonly emailProviderFactory: Pick<typeof EmailProviderFactory, 'create'>;
  private readonly emailSender?: BonusApprovalEmailSender;

  constructor(deps: BonusApprovalServiceDeps = {}) {
    this.tenantConfig = deps.tenantConfig ?? tenantConfigService;
    this.notificationConfigService =
      deps.notificationConfigService ?? new NotificationConfigService();
    this.emailProviderFactory = deps.emailProviderFactory ?? EmailProviderFactory;
    this.emailSender = deps.emailSender;
  }

  async getSettings(organizationId: number): Promise<BonusApprovalSettings> {
    const raw = await this.tenantConfig.getConfig(organizationId, BONUS_APPROVAL_CONFIG_KEY);
    return normalizeBonusApprovalSettings(raw);
  }

  async updateSettings(
    organizationId: number,
    updates: Partial<BonusApprovalSettings>
  ): Promise<BonusApprovalSettings> {
    if (organizationId === undefined || organizationId === null) {
      throw new BonusApprovalError('Organization is required', 400);
    }

    const current = await this.getSettings(organizationId);
    const next: BonusApprovalSettings = {
      enabled: current.enabled,
      threshold: current.threshold,
      approverEmails: [...current.approverEmails],
    };

    if (updates.enabled !== undefined) {
      if (typeof updates.enabled !== 'boolean') {
        throw new BonusApprovalError('enabled must be a boolean', 400);
      }
      next.enabled = updates.enabled;
    }

    if (updates.threshold !== undefined) {
      if (updates.threshold === null) {
        next.threshold = null;
      } else if (!isValidThreshold(updates.threshold)) {
        throw new BonusApprovalError(
          'threshold must be a non-negative number or null',
          400
        );
      } else {
        next.threshold =
          typeof updates.threshold === 'string'
            ? updates.threshold.trim()
            : updates.threshold;
      }
    }

    if (updates.approverEmails !== undefined) {
      if (
        !Array.isArray(updates.approverEmails) ||
        updates.approverEmails.some(
          (email) => typeof email !== 'string' || !EMAIL_PATTERN.test(email.trim())
        )
      ) {
        throw new BonusApprovalError('approverEmails must be an array of valid emails', 400);
      }
      next.approverEmails = Array.from(
        new Set(updates.approverEmails.map((email) => email.trim().toLowerCase()))
      );
    }

    await this.tenantConfig.setConfig(
      organizationId,
      BONUS_APPROVAL_CONFIG_KEY,
      next,
      'Per-organization bonus approval threshold and approver notification settings'
    );

    return next;
  }

  /**
   * Resolve the approval status a bonus of `amount` should receive.
   */
  async evaluateApprovalStatus(
    organizationId: number,
    amount: string | number
  ): Promise<{ status: BonusApprovalStatus; settings: BonusApprovalSettings }> {
    const settings = await this.getSettings(organizationId);
    const status: BonusApprovalStatus = requiresBonusApproval(amount, settings)
      ? 'pending_approval'
      : 'not_required';
    return { status, settings };
  }

  async getApprovers(
    organizationId: number,
    settings?: BonusApprovalSettings
  ): Promise<BonusApprover[]> {
    const resolvedSettings = settings ?? (await this.getSettings(organizationId));
    const approvers = new Map<string, BonusApprover>();

    for (const email of resolvedSettings.approverEmails) {
      const normalized = email.trim().toLowerCase();
      if (!normalized) continue;
      if (!approvers.has(normalized)) {
        approvers.set(normalized, { email: normalized });
      }
    }

    const result = await pool.query(
      `SELECT id, email, name
       FROM users
       WHERE organization_id = $1
         AND role = 'EMPLOYER'
         AND email IS NOT NULL
         AND email <> ''
       ORDER BY id ASC`,
      [organizationId]
    );

    for (const row of result.rows) {
      const email = String(row.email ?? '').trim();
      if (!email) continue;
      const key = email.toLowerCase();
      if (approvers.has(key)) continue;
      approvers.set(key, {
        id: row.id,
        email,
        name: row.name ?? null,
      });
    }

    return Array.from(approvers.values());
  }

  private async safeNotifyApprovers(
    organizationId: number,
    run: PayrollRun,
    item: PayrollItem,
    settings: BonusApprovalSettings
  ): Promise<ApproverNotificationResult[]> {
    try {
      return await this.notifyApprovalRequested(organizationId, run, item, settings);
    } catch (error) {
      logger.error('Failed to notify approvers about pending bonus approval', {
        organizationId,
        payrollRunId: run.id,
        payrollItemId: item.id,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return [];
    }
  }

  async notifyApprovalRequested(
    organizationId: number,
    run: PayrollRun,
    item: PayrollItem,
    settings?: BonusApprovalSettings
  ): Promise<ApproverNotificationResult[]> {
    const resolvedSettings = settings ?? (await this.getSettings(organizationId));
    const approvers = await this.getApprovers(organizationId, resolvedSettings);

    if (approvers.length === 0) {
      logger.warn('No approvers found for organization; bonus approval notification skipped', {
        organizationId,
        payrollRunId: run.id,
        payrollItemId: item.id,
      });
      return [];
    }

    const assetCode = run.asset_code || 'XLM';
    const thresholdLabel =
      resolvedSettings.threshold !== null && resolvedSettings.threshold !== undefined
        ? `${resolvedSettings.threshold} ${assetCode}`
        : 'n/a';
    const subject = `Bonus approval required: ${item.amount} ${assetCode} for employee #${item.employee_id}`;

    const detailLines = [
      'A bonus payment requires approval before the payroll run can be executed.',
      '',
      `Organization ID: ${organizationId}`,
      `Payroll run ID: ${run.id} (batch ${run.batch_id})`,
      `Payroll item ID: ${item.id}`,
      `Employee ID: ${item.employee_id}`,
      `Amount: ${item.amount} ${assetCode}`,
      `Approval threshold: ${thresholdLabel}`,
      `Action: POST /api/v1/payroll-bonus/items/${item.id}/approve or POST /api/v1/payroll-bonus/items/${item.id}/reject`,
    ];

    if (item.description) {
      detailLines.splice(8, 0, `Description: ${item.description}`);
    }

    const text = detailLines.join('\n');
    const html = [
      '<p>A bonus payment requires approval before the payroll run can be executed.</p>',
      '<ul>',
      `<li><strong>Organization ID:</strong> ${escapeHtml(String(organizationId))}</li>`,
      `<li><strong>Payroll run ID:</strong> ${escapeHtml(String(run.id))} (batch ${escapeHtml(String(run.batch_id))})</li>`,
      `<li><strong>Payroll item ID:</strong> ${escapeHtml(String(item.id))}</li>`,
      `<li><strong>Employee ID:</strong> ${escapeHtml(String(item.employee_id))}</li>`,
      `<li><strong>Amount:</strong> ${escapeHtml(String(item.amount))} ${escapeHtml(assetCode)}</li>`,
      `<li><strong>Approval threshold:</strong> ${escapeHtml(String(thresholdLabel))}</li>`,
      ...(item.description
        ? [`<li><strong>Description:</strong> ${escapeHtml(item.description)}</li>`]
        : []),
      '</ul>',
      `<p>Approve or reject via <code>/api/v1/payroll-bonus/items/${escapeHtml(String(item.id))}/approve</code> or <code>/reject</code>.</p>`,
    ].join('');

    const results: ApproverNotificationResult[] = [];

    for (const approver of approvers) {
      try {
        const result = await this.sendApprovalEmail({
          organizationId,
          to: approver.email,
          subject,
          text,
          html,
        });

        results.push({
          email: approver.email,
          success: result.success,
          messageId: result.messageId,
          error: result.error,
        });

        if (!result.success) {
          logger.error('Bonus approval notification email failed', {
            organizationId,
            payrollItemId: item.id,
            recipient: approver.email,
            error: result.error || 'Unknown error',
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        results.push({ email: approver.email, success: false, error: message });
        logger.error('Bonus approval notification error', {
          organizationId,
          payrollItemId: item.id,
          recipient: approver.email,
          error: message,
        });
      }
    }

    return results;
  }

  private async sendApprovalEmail(input: BonusApprovalEmailInput): Promise<EmailSendResult> {
    if (this.emailSender) {
      return this.emailSender(input);
    }

    const notificationConfig = await this.notificationConfigService.getConfig(
      input.organizationId
    );

    if (!notificationConfig.emailEnabled) {
      return { success: false, error: 'Email notifications are disabled for organization' };
    }

    const providerType = notificationConfig.emailProvider as EmailProviderType;
    const apiKey =
      providerType === EmailProviderType.SENDGRID
        ? config.SENDGRID_API_KEY
        : config.RESEND_API_KEY;

    if (!apiKey) {
      return {
        success: false,
        error: `Missing API key for email provider: ${providerType}`,
      };
    }

    const fromEmail =
      notificationConfig.fromEmail || config.EMAIL_FROM_ADDRESS || 'noreply@payd.example.com';
    const fromName =
      notificationConfig.fromName || config.EMAIL_FROM_NAME || 'PayD Payroll';

    const providerConfig: EmailProviderConfig = {
      type: providerType,
      apiKey,
      fromEmail,
    };
    const provider: IEmailProvider = this.emailProviderFactory.create(providerConfig);

    return provider.send({
      to: input.to,
      from: `${fromName} <${fromEmail}>`,
      subject: input.subject,
      html: input.html,
      text: input.text,
    });
  }

  /**
   * Create a bonus item and route it through the org's approval threshold.
   */
  async submitBonusItem(
    organizationId: number,
    input: {
      payroll_run_id: number;
      employee_id: number;
      amount: string;
      description?: string;
      metadata?: string;
      bonus_type?: BonusType;
      performance_score?: number;
    }
  ): Promise<{
    item: PayrollItem;
    settings: BonusApprovalSettings;
    approvalStatus: BonusApprovalStatus;
    notifications: ApproverNotificationResult[];
  }> {
    const run = await PayrollBonusService.getPayrollRunById(input.payroll_run_id);
    if (!run || run.organization_id !== organizationId) {
      throw new BonusApprovalError('Payroll run not found', 404);
    }

    const settings = await this.getSettings(organizationId);
    const approvalStatus: BonusApprovalStatus = requiresBonusApproval(input.amount, settings)
      ? 'pending_approval'
      : 'not_required';

    const item = await PayrollBonusService.addBonusItem({
      ...input,
      approval_status: approvalStatus,
      approval_requested_at: approvalStatus === 'pending_approval' ? new Date() : null,
    });

    const notifications =
      approvalStatus === 'pending_approval'
        ? await this.safeNotifyApprovers(organizationId, run, item, settings)
        : [];

    return { item, settings, approvalStatus, notifications };
  }

  /**
   * Create a batch of bonus items, evaluating each item independently against
   * the org threshold and notifying approvers for every pending item.
   */
  async submitBatchBonusItems(
    organizationId: number,
    payrollRunId: number,
    items: CreateBatchBonusItemInput[]
  ): Promise<{
    items: PayrollItem[];
    settings: BonusApprovalSettings;
    pendingCount: number;
    notifications: ApproverNotificationResult[];
  }> {
    const run = await PayrollBonusService.getPayrollRunById(payrollRunId);
    if (!run || run.organization_id !== organizationId) {
      throw new BonusApprovalError('Payroll run not found', 404);
    }

    const settings = await this.getSettings(organizationId);
    const requestedAt = new Date();

    const preparedItems = items.map((item) => {
      const status: BonusApprovalStatus = requiresBonusApproval(item.amount, settings)
        ? 'pending_approval'
        : 'not_required';
      return {
        ...item,
        approval_status: status,
        approval_requested_at: status === 'pending_approval' ? requestedAt : null,
      };
    });

    const insertedItems = await PayrollBonusService.addBatchBonusItems(
      payrollRunId,
      preparedItems
    );

    const pendingItems = insertedItems.filter(
      (item) => item.approval_status === 'pending_approval'
    );
    const notifications: ApproverNotificationResult[] = [];

    for (const item of pendingItems) {
      const itemNotifications = await this.safeNotifyApprovers(
        organizationId,
        run,
        item,
        settings
      );
      notifications.push(...itemNotifications);
    }

    return {
      items: insertedItems,
      settings,
      pendingCount: pendingItems.length,
      notifications,
    };
  }

  private async loadPendingBonusItem(
    organizationId: number,
    itemId: number
  ): Promise<{ item: PayrollItem; run: PayrollRun }> {
    const item = await PayrollBonusService.getPayrollItemById(itemId);
    if (!item) {
      throw new BonusApprovalError('Payroll item not found', 404);
    }

    const run = await PayrollBonusService.getPayrollRunById(item.payroll_run_id);
    if (!run || run.organization_id !== organizationId) {
      throw new BonusApprovalError('Payroll item not found', 404);
    }

    if (item.item_type !== 'bonus') {
      throw new BonusApprovalError('Only bonus items can be approved or rejected', 400);
    }

    if (item.approval_status !== 'pending_approval') {
      throw new BonusApprovalError(
        `Bonus item is not pending approval (current status: ${item.approval_status || 'unknown'})`,
        409
      );
    }

    return { item, run };
  }

  private async updateApprovalDecision(
    itemId: number,
    status: 'approved' | 'rejected',
    actor: BonusApprovalActor,
    rejectionReason: string | null
  ): Promise<PayrollItem> {
    const result = await pool.query(
      `UPDATE payroll_items
       SET approval_status = $1,
           approval_reviewed_at = CURRENT_TIMESTAMP,
           approval_reviewed_by = $2,
           approval_reviewed_by_email = $3,
           rejection_reason = $4
       WHERE id = $5 AND approval_status = 'pending_approval'
       RETURNING *`,
      [status, actor.id ?? null, actor.email ?? null, rejectionReason, itemId]
    );

    if (!result.rows[0]) {
      throw new BonusApprovalError('Bonus item is no longer pending approval', 409);
    }

    return result.rows[0];
  }

  async approveItem(
    organizationId: number,
    itemId: number,
    actor: BonusApprovalActor,
    context: BonusApprovalContext = {}
  ): Promise<BonusApprovalDecisionResult> {
    const { item, run } = await this.loadPendingBonusItem(organizationId, itemId);
    const settings = await this.getSettings(organizationId);

    const updated = await this.updateApprovalDecision(itemId, 'approved', actor, null);

    const auditLog = await PayrollAuditService.logBonusApproved(
      organizationId,
      item.payroll_run_id,
      item.id,
      item.employee_id,
      item.amount,
      run.asset_code || 'XLM',
      { type: actor.type || 'user', id: actor.id, email: actor.email },
      {
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        threshold: settings.threshold,
        metadata: {
          approval_requested_at: item.approval_requested_at ?? null,
        },
      }
    );

    return { item: updated, auditLog };
  }

  async rejectItem(
    organizationId: number,
    itemId: number,
    actor: BonusApprovalActor,
    reason: string,
    context: BonusApprovalContext = {}
  ): Promise<BonusApprovalDecisionResult> {
    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason) {
      throw new BonusApprovalError('Rejection reason is required', 400);
    }

    const { item, run } = await this.loadPendingBonusItem(organizationId, itemId);
    const settings = await this.getSettings(organizationId);

    const updated = await this.updateApprovalDecision(itemId, 'rejected', actor, trimmedReason);

    const auditLog = await PayrollAuditService.logBonusRejected(
      organizationId,
      item.payroll_run_id,
      item.id,
      item.employee_id,
      item.amount,
      run.asset_code || 'XLM',
      trimmedReason,
      { type: actor.type || 'user', id: actor.id, email: actor.email },
      {
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        threshold: settings.threshold,
        metadata: {
          approval_requested_at: item.approval_requested_at ?? null,
        },
      }
    );

    return { item: updated, auditLog };
  }

  async getPendingApprovals(
    organizationId: number,
    page: number = 1,
    limit: number = 20
  ): Promise<{ data: PayrollItemWithEmployee[]; total: number }> {
    const offset = (page - 1) * limit;

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM payroll_items pi
       JOIN payroll_runs pr ON pi.payroll_run_id = pr.id
       WHERE pr.organization_id = $1
         AND pi.item_type = 'bonus'
         AND pi.approval_status = 'pending_approval'`,
      [organizationId]
    );
    const total = Number.parseInt(countResult.rows[0]?.count ?? '0', 10);

    const dataResult = await pool.query(
      `SELECT pi.*, e.first_name as employee_first_name, e.last_name as employee_last_name,
              e.email as employee_email, e.wallet_address as employee_wallet_address,
              pr.batch_id
       FROM payroll_items pi
       JOIN payroll_runs pr ON pi.payroll_run_id = pr.id
       JOIN employees e ON pi.employee_id = e.id
       WHERE pr.organization_id = $1
         AND pi.item_type = 'bonus'
         AND pi.approval_status = 'pending_approval'
       ORDER BY pi.approval_requested_at ASC NULLS FIRST, pi.created_at ASC
       LIMIT $2 OFFSET $3`,
      [organizationId, limit, offset]
    );

    return { data: dataResult.rows, total };
  }

  async countPendingApprovalsForRun(payrollRunId: number): Promise<number> {
    const result = await pool.query(
      `SELECT COUNT(*) FROM payroll_items
       WHERE payroll_run_id = $1
         AND item_type = 'bonus'
         AND approval_status = 'pending_approval'`,
      [payrollRunId]
    );
    return Number.parseInt(result.rows[0]?.count ?? '0', 10);
  }
}

export const bonusApprovalService = new BonusApprovalService();

export default bonusApprovalService;

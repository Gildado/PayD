import { pool } from '../../config/database.js';
import {
  BonusApprovalService,
  BonusApprovalError,
  BonusApprovalSettings,
  BONUS_APPROVAL_CONFIG_KEY,
  compareDecimalAmounts,
  normalizeBonusApprovalSettings,
  requiresBonusApproval,
} from '../bonusApprovalService.js';
import { PayrollAuditService } from '../payrollAuditService.js';
import {
  PayrollBonusService,
  PayrollItem,
  PayrollItemWithEmployee,
  PayrollRun,
} from '../payrollBonusService.js';

jest.mock('../../config/database.js', () => ({
  pool: {
    query: jest.fn(),
    connect: jest.fn(),
  },
  query: jest.fn(),
}));

// Avoid instantiating the default TenantConfigService (it starts a cache timer
// and Redis fallback in unit tests where the service is injected instead).
jest.mock('../tenantConfigService.js', () => ({
  __esModule: true,
  default: { getConfig: jest.fn(), setConfig: jest.fn() },
  TenantConfigService: class {},
}));

const mockPoolQuery = pool.query as unknown as jest.Mock;

const baseRun: PayrollRun = {
  id: 100,
  organization_id: 42,
  batch_id: 'PAYROLL-BATCH-1',
  status: 'draft',
  period_start: new Date('2026-01-01'),
  period_end: new Date('2026-01-31'),
  total_base_amount: '0',
  total_bonus_amount: '0',
  total_amount: '0',
  asset_code: 'XLM',
  created_at: new Date('2026-01-01'),
  updated_at: new Date('2026-01-01'),
};

const makeBonusItem = (overrides: Partial<PayrollItem> = {}): PayrollItem => ({
  id: 500,
  payroll_run_id: 100,
  employee_id: 9,
  item_type: 'bonus',
  amount: '1500.0000000',
  description: 'Q1 bonus',
  status: 'pending',
  approval_status: 'pending_approval',
  approval_requested_at: new Date('2026-01-02'),
  created_at: new Date('2026-01-02'),
  updated_at: new Date('2026-01-02'),
  ...overrides,
});

const thresholdSettings = (overrides: Partial<BonusApprovalSettings> = {}): BonusApprovalSettings => ({
  enabled: true,
  threshold: 1000,
  approverEmails: [],
  ...overrides,
});

function createService(): {
  service: BonusApprovalService;
  tenantConfig: { getConfig: jest.Mock; setConfig: jest.Mock };
  notificationConfigService: { getConfig: jest.Mock };
  emailSender: jest.Mock;
} {
  const tenantConfig = {
    getConfig: jest.fn(),
    setConfig: jest.fn().mockResolvedValue({}),
  };
  const notificationConfigService = {
    getConfig: jest.fn().mockResolvedValue({
      organizationId: 42,
      emailEnabled: true,
      pushEnabled: false,
      emailProvider: 'resend',
      fromEmail: 'payroll@acme.com',
      fromName: 'Acme Payroll',
      locale: 'en',
    }),
  };
  const emailSender = jest.fn().mockResolvedValue({ success: true, messageId: 'msg-1' });

  const service = new BonusApprovalService({
    tenantConfig: tenantConfig as any,
    notificationConfigService: notificationConfigService as any,
    emailSender,
  });

  return { service, tenantConfig, notificationConfigService, emailSender };
}

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockPoolQuery.mockReset();
});

describe('Bonus approval threshold evaluation', () => {
  it('does not require approval when the amount equals the threshold', () => {
    expect(requiresBonusApproval('1000', thresholdSettings({ threshold: 1000 }))).toBe(false);
    expect(requiresBonusApproval('1000.0000000', thresholdSettings({ threshold: 1000 }))).toBe(false);
  });

  it('requires approval only when the amount is strictly above the threshold', () => {
    const settings = thresholdSettings({ threshold: 1000 });
    expect(requiresBonusApproval('999.9999999', settings)).toBe(false);
    expect(requiresBonusApproval('1000.0000001', settings)).toBe(true);
    expect(requiresBonusApproval('1000.01', settings)).toBe(true);
  });

  it('compares decimal thresholds without floating point drift', () => {
    const settings = thresholdSettings({ threshold: '0.1' });
    expect(requiresBonusApproval('0.1000000', settings)).toBe(false);
    expect(requiresBonusApproval('0.1000001', settings)).toBe(true);
    expect(compareDecimalAmounts('1000.0000000', '1000')).toBe(0);
  });

  it('respects string thresholds with trailing zeros', () => {
    const settings = thresholdSettings({ threshold: '500.5000000' });
    expect(requiresBonusApproval('500.5000000', settings)).toBe(false);
    expect(requiresBonusApproval('500.5000001', settings)).toBe(true);
  });

  it('never requires approval when the workflow is disabled', () => {
    const settings = thresholdSettings({ enabled: false, threshold: 10 });
    expect(requiresBonusApproval('999999', settings)).toBe(false);
  });

  it('never requires approval when no threshold is configured', () => {
    expect(requiresBonusApproval('999999', thresholdSettings({ threshold: null }))).toBe(false);
  });

  it('treats a zero threshold as requiring approval for any positive amount', () => {
    const settings = thresholdSettings({ threshold: 0 });
    expect(requiresBonusApproval('0', settings)).toBe(false);
    expect(requiresBonusApproval('0.0000001', settings)).toBe(true);
  });

  it('throws a 400 error for malformed amounts', () => {
    expect(() => requiresBonusApproval('not-a-number', thresholdSettings())).toThrow(
      BonusApprovalError
    );
  });
});

describe('BonusApprovalSettings normalization', () => {
  it('returns defaults for missing or invalid config', () => {
    expect(normalizeBonusApprovalSettings(null)).toEqual({
      enabled: true,
      threshold: null,
      approverEmails: [],
    });
    expect(normalizeBonusApprovalSettings('not json')).toEqual({
      enabled: true,
      threshold: null,
      approverEmails: [],
    });
  });

  it('parses JSON strings and normalizes approver emails', () => {
    expect(
      normalizeBonusApprovalSettings(
        JSON.stringify({
          enabled: true,
          threshold: '750.50',
          approverEmails: ['Boss@Acme.com', 'boss@acme.com', 'invalid'],
        })
      )
    ).toEqual({
      enabled: true,
      threshold: '750.50',
      approverEmails: ['boss@acme.com'],
    });
  });
});

describe('BonusApprovalService settings', () => {
  it('loads settings from the tenant configuration key', async () => {
    const { service, tenantConfig } = createService();
    tenantConfig.getConfig.mockResolvedValueOnce({
      enabled: true,
      threshold: 2500,
      approverEmails: ['approver@acme.com'],
    });

    const settings = await service.getSettings(42);

    expect(tenantConfig.getConfig).toHaveBeenCalledWith(42, BONUS_APPROVAL_CONFIG_KEY);
    expect(settings).toEqual({
      enabled: true,
      threshold: 2500,
      approverEmails: ['approver@acme.com'],
    });
  });

  it('updates and persists normalized per-org threshold settings', async () => {
    const { service, tenantConfig } = createService();
    tenantConfig.getConfig.mockResolvedValueOnce(thresholdSettings({ threshold: null }));

    const updated = await service.updateSettings(42, {
      threshold: 2000,
      approverEmails: ['Boss@Acme.com', 'boss@acme.com', 'finance@acme.com'],
    });

    expect(updated).toEqual({
      enabled: true,
      threshold: 2000,
      approverEmails: ['boss@acme.com', 'finance@acme.com'],
    });
    expect(tenantConfig.setConfig).toHaveBeenCalledWith(
      42,
      BONUS_APPROVAL_CONFIG_KEY,
      updated,
      expect.any(String)
    );
  });

  it('allows clearing the threshold and disabling the workflow', async () => {
    const { service, tenantConfig } = createService();
    tenantConfig.getConfig.mockResolvedValueOnce(thresholdSettings({ threshold: 1000 }));

    const updated = await service.updateSettings(42, { threshold: null, enabled: false });

    expect(updated.threshold).toBeNull();
    expect(updated.enabled).toBe(false);
    expect(tenantConfig.setConfig).toHaveBeenCalledTimes(1);
  });

  it('rejects negative thresholds and malformed approver emails', async () => {
    const { service, tenantConfig } = createService();
    tenantConfig.getConfig.mockResolvedValue(thresholdSettings());

    await expect(service.updateSettings(42, { threshold: -1 })).rejects.toMatchObject({
      name: 'BonusApprovalError',
      statusCode: 400,
    });
    await expect(
      service.updateSettings(42, { approverEmails: ['not-an-email'] })
    ).rejects.toMatchObject({
      name: 'BonusApprovalError',
      statusCode: 400,
    });
    expect(tenantConfig.setConfig).not.toHaveBeenCalled();
  });
});

describe('BonusApprovalService.submitBonusItem', () => {
  it('leaves a bonus at the threshold as not_required without notifying approvers', async () => {
    const { service, emailSender } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    const tenantConfig = (service as any).tenantConfig;
    tenantConfig.getConfig.mockResolvedValue(thresholdSettings({ threshold: 1000 }));
    const addBonusItemSpy = jest
      .spyOn(PayrollBonusService, 'addBonusItem')
      .mockImplementation(async (input) =>
        makeBonusItem({
          id: 501,
          amount: input.amount,
          approval_status: input.approval_status,
          approval_requested_at: input.approval_requested_at ?? null,
        })
      );

    const result = await service.submitBonusItem(42, {
      payroll_run_id: 100,
      employee_id: 9,
      amount: '1000.0000000',
    });

    expect(result.approvalStatus).toBe('not_required');
    expect(result.item.approval_status).toBe('not_required');
    expect(addBonusItemSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        approval_status: 'not_required',
        approval_requested_at: null,
      })
    );
    expect(emailSender).not.toHaveBeenCalled();
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it('marks a bonus above the threshold as pending_approval and notifies approvers', async () => {
    const { service, emailSender } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    (service as any).tenantConfig.getConfig.mockResolvedValue(
      thresholdSettings({ threshold: 1000, approverEmails: ['finance@external.com'] })
    );
    const addBonusItemSpy = jest
      .spyOn(PayrollBonusService, 'addBonusItem')
      .mockImplementation(async (input) =>
        makeBonusItem({
          id: 501,
          amount: input.amount,
          description: input.description,
          approval_status: input.approval_status,
          approval_requested_at: input.approval_requested_at ?? null,
        })
      );
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        { id: 7, email: 'boss@acme.com', name: 'Boss' },
        { id: 8, email: 'finance@external.com', name: 'Finance' },
      ],
    });

    const result = await service.submitBonusItem(42, {
      payroll_run_id: 100,
      employee_id: 9,
      amount: '1000.0000001',
      description: 'Large retention bonus',
    });

    expect(result.approvalStatus).toBe('pending_approval');
    expect(result.item.approval_status).toBe('pending_approval');
    expect(addBonusItemSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        approval_status: 'pending_approval',
        approval_requested_at: expect.any(Date),
      })
    );

    // External configured approver and org EMPLOYER both notified, deduplicated
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("role = 'EMPLOYER'"),
      [42]
    );
    expect(emailSender).toHaveBeenCalledTimes(2);
    expect(emailSender.mock.calls.map(([input]) => input.to).sort()).toEqual([
      'boss@acme.com',
      'finance@external.com',
    ]);
    const firstMessage = emailSender.mock.calls[0]![0];
    expect(firstMessage.subject).toContain('Bonus approval required');
    expect(firstMessage.subject).toContain('1000.0000001');
    expect(firstMessage.text).toContain('Payroll item ID: 501');
    expect(firstMessage.text).toContain('Approval threshold: 1000 XLM');
    expect(firstMessage.html).toContain('Large retention bonus');
    expect(result.notifications).toHaveLength(2);
    expect(result.notifications.every((notification) => notification.success)).toBe(true);
  });

  it('keeps the pending bonus even when notifying approvers fails', async () => {
    const { service, emailSender } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    (service as any).tenantConfig.getConfig.mockResolvedValue(thresholdSettings({ threshold: 500 }));
    jest.spyOn(PayrollBonusService, 'addBonusItem').mockResolvedValue(makeBonusItem());
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: 7, email: 'boss@acme.com' }] });
    emailSender.mockResolvedValueOnce({ success: false, error: 'smtp down' });

    const result = await service.submitBonusItem(42, {
      payroll_run_id: 100,
      employee_id: 9,
      amount: '1500',
    });

    expect(result.item.approval_status).toBe('pending_approval');
    expect(result.notifications).toEqual([
      { email: 'boss@acme.com', success: false, error: 'smtp down' },
    ]);
  });

  it('does not fail bonus creation when approver lookup throws', async () => {
    const { service } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    (service as any).tenantConfig.getConfig.mockResolvedValue(thresholdSettings({ threshold: 500 }));
    jest.spyOn(PayrollBonusService, 'addBonusItem').mockResolvedValue(makeBonusItem());
    mockPoolQuery.mockRejectedValueOnce(new Error('users table unavailable'));

    const result = await service.submitBonusItem(42, {
      payroll_run_id: 100,
      employee_id: 9,
      amount: '1500',
    });

    expect(result.item.approval_status).toBe('pending_approval');
    expect(result.notifications).toEqual([]);
  });

  it('rejects a payroll run that does not belong to the organization', async () => {
    const { service } = createService();
    jest
      .spyOn(PayrollBonusService, 'getPayrollRunById')
      .mockResolvedValue({ ...baseRun, organization_id: 999 });

    await expect(
      service.submitBonusItem(42, {
        payroll_run_id: 100,
        employee_id: 9,
        amount: '1500',
      })
    ).rejects.toMatchObject({ name: 'BonusApprovalError', statusCode: 404 });
  });
});

describe('BonusApprovalService.submitBatchBonusItems', () => {
  it('evaluates each batch item independently against the org threshold', async () => {
    const { service, emailSender } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    (service as any).tenantConfig.getConfig.mockResolvedValue(thresholdSettings({ threshold: 1000 }));
    const addBatchSpy = jest
      .spyOn(PayrollBonusService, 'addBatchBonusItems')
      .mockImplementation(async (_runId, items) =>
        items.map((item, index) =>
          makeBonusItem({
            id: 600 + index,
            employee_id: item.employee_id,
            amount: item.amount,
            approval_status: item.approval_status,
            approval_requested_at: item.approval_requested_at ?? null,
          })
        )
      );
    mockPoolQuery.mockResolvedValueOnce({
      rows: [{ id: 7, email: 'boss@acme.com', name: 'Boss' }],
    });

    const result = await service.submitBatchBonusItems(42, 100, [
      { employee_id: 1, amount: '1000.0000000' },
      { employee_id: 2, amount: '1000.0000001' },
      { employee_id: 3, amount: '250' },
    ]);

    const prepared = addBatchSpy.mock.calls[0]![1];
    expect(prepared.map((item: any) => item.approval_status)).toEqual([
      'not_required',
      'pending_approval',
      'not_required',
    ]);
    expect(result.pendingCount).toBe(1);
    expect(result.items[1]!.approval_status).toBe('pending_approval');
    expect(emailSender).toHaveBeenCalledTimes(1);
    expect(result.notifications).toHaveLength(1);
    expect(result.notifications[0]!.email).toBe('boss@acme.com');
  });
});

describe('BonusApprovalService.approveItem', () => {
  it('approves a pending bonus and writes an approval audit entry', async () => {
    const { service, tenantConfig } = createService();
    const pendingItem = makeBonusItem();
    const runSpy = jest
      .spyOn(PayrollBonusService, 'getPayrollRunById')
      .mockResolvedValue(baseRun);
    jest.spyOn(PayrollBonusService, 'getPayrollItemById').mockResolvedValue(pendingItem);
    tenantConfig.getConfig.mockResolvedValue(thresholdSettings({ threshold: 1000 }));
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        {
          ...pendingItem,
          approval_status: 'approved',
          approval_reviewed_by: '77',
          approval_reviewed_by_email: 'approver@acme.com',
        },
      ],
    });
    const auditSpy = jest
      .spyOn(PayrollAuditService, 'logBonusApproved')
      .mockResolvedValue({ id: 901 } as any);

    const result = await service.approveItem(
      42,
      500,
      { type: 'user', id: '77', email: 'approver@acme.com' },
      { ipAddress: '1.2.3.4', userAgent: 'jest' }
    );

    expect(result.item.approval_status).toBe('approved');
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("approval_status = 'pending_approval'"),
      ['approved', '77', 'approver@acme.com', null, 500]
    );
    expect(auditSpy).toHaveBeenCalledWith(
      42,
      100,
      500,
      9,
      '1500.0000000',
      'XLM',
      { type: 'user', id: '77', email: 'approver@acme.com' },
      expect.objectContaining({
        threshold: 1000,
        ipAddress: '1.2.3.4',
        userAgent: 'jest',
        metadata: expect.objectContaining({
          approval_requested_at: pendingItem.approval_requested_at,
        }),
      })
    );
    expect(runSpy).toHaveBeenCalledWith(100);
  });

  it('rejects approval when the bonus is not pending_approval', async () => {
    const { service, tenantConfig } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    jest
      .spyOn(PayrollBonusService, 'getPayrollItemById')
      .mockResolvedValue(makeBonusItem({ approval_status: 'not_required' }));
    tenantConfig.getConfig.mockResolvedValue(thresholdSettings());
    const auditSpy = jest.spyOn(PayrollAuditService, 'logBonusApproved');

    await expect(service.approveItem(42, 500, { id: '77' })).rejects.toMatchObject({
      name: 'BonusApprovalError',
      statusCode: 409,
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(auditSpy).not.toHaveBeenCalled();
  });

  it('rejects approval for an item from another organization', async () => {
    const { service } = createService();
    jest
      .spyOn(PayrollBonusService, 'getPayrollRunById')
      .mockResolvedValue({ ...baseRun, organization_id: 999 });
    jest.spyOn(PayrollBonusService, 'getPayrollItemById').mockResolvedValue(makeBonusItem());

    await expect(service.approveItem(42, 500, { id: '77' })).rejects.toMatchObject({
      name: 'BonusApprovalError',
      statusCode: 404,
    });
  });

  it('reports a conflict when another approver already resolved the item', async () => {
    const { service, tenantConfig } = createService();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    jest.spyOn(PayrollBonusService, 'getPayrollItemById').mockResolvedValue(makeBonusItem());
    tenantConfig.getConfig.mockResolvedValue(thresholdSettings());
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    await expect(service.approveItem(42, 500, { id: '77' })).rejects.toMatchObject({
      name: 'BonusApprovalError',
      statusCode: 409,
    });
  });
});

describe('BonusApprovalService.rejectItem', () => {
  it('requires a rejection reason', async () => {
    const { service } = createService();
    await expect(service.rejectItem(42, 500, { id: '77' }, '   ')).rejects.toMatchObject({
      name: 'BonusApprovalError',
      statusCode: 400,
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it('rejects a pending bonus and writes a rejection audit entry', async () => {
    const { service, tenantConfig } = createService();
    const pendingItem = makeBonusItem();
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(baseRun);
    jest.spyOn(PayrollBonusService, 'getPayrollItemById').mockResolvedValue(pendingItem);
    tenantConfig.getConfig.mockResolvedValue(thresholdSettings({ threshold: 1000 }));
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        {
          ...pendingItem,
          approval_status: 'rejected',
          rejection_reason: 'Not eligible',
          approval_reviewed_by: '77',
          approval_reviewed_by_email: 'approver@acme.com',
        },
      ],
    });
    const auditSpy = jest
      .spyOn(PayrollAuditService, 'logBonusRejected')
      .mockResolvedValue({ id: 902 } as any);

    const result = await service.rejectItem(
      42,
      500,
      { type: 'user', id: '77', email: 'approver@acme.com' },
      '  Not eligible  ',
      { ipAddress: '5.6.7.8' }
    );

    expect(result.item.approval_status).toBe('rejected');
    expect(result.item.rejection_reason).toBe('Not eligible');
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("approval_status = 'pending_approval'"),
      ['rejected', '77', 'approver@acme.com', 'Not eligible', 500]
    );
    expect(auditSpy).toHaveBeenCalledWith(
      42,
      100,
      500,
      9,
      '1500.0000000',
      'XLM',
      'Not eligible',
      { type: 'user', id: '77', email: 'approver@acme.com' },
      expect.objectContaining({ threshold: 1000, ipAddress: '5.6.7.8' })
    );
  });
});

describe('PayrollAuditService approval audit entries', () => {
  it('inserts bonus_approved audit entries with approval metadata', async () => {
    const logSpy = jest.spyOn(PayrollAuditService, 'log').mockResolvedValue({ id: 1 } as any);

    await PayrollAuditService.logBonusApproved(
      42,
      100,
      500,
      9,
      '1500.0000000',
      'XLM',
      { type: 'user', id: '77', email: 'approver@acme.com' },
      { threshold: 1000, ipAddress: '1.2.3.4' }
    );

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 42,
        payrollRunId: 100,
        payrollItemId: 500,
        employeeId: 9,
        action: 'bonus_approved',
        actorType: 'user',
        actorId: '77',
        actorEmail: 'approver@acme.com',
        amount: '1500.0000000',
        assetCode: 'XLM',
        oldStatus: 'pending_approval',
        newStatus: 'approved',
        metadata: expect.objectContaining({
          approval_status: 'approved',
          approval_threshold: 1000,
        }),
      })
    );
  });

  it('inserts bonus_rejected audit entries with the rejection reason', async () => {
    const logSpy = jest.spyOn(PayrollAuditService, 'log').mockResolvedValue({ id: 2 } as any);

    await PayrollAuditService.logBonusRejected(
      42,
      100,
      500,
      9,
      '1500.0000000',
      'XLM',
      'Not eligible',
      { type: 'user', id: '77', email: 'approver@acme.com' },
      { threshold: 1000 }
    );

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'bonus_rejected',
        oldStatus: 'pending_approval',
        newStatus: 'rejected',
        metadata: expect.objectContaining({
          approval_status: 'rejected',
          rejection_reason: 'Not eligible',
          approval_threshold: 1000,
        }),
      })
    );
  });
});

describe('BonusApprovalService queries', () => {
  it('counts pending approvals for a payroll run', async () => {
    const { service } = createService();
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ count: '2' }] });

    await expect(service.countPendingApprovalsForRun(100)).resolves.toBe(2);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("approval_status = 'pending_approval'"),
      [100]
    );
  });

  it('lists pending approvals scoped to the organization', async () => {
    const { service } = createService();
    const pending: PayrollItemWithEmployee = {
      ...makeBonusItem(),
      employee_first_name: 'Jane',
      employee_last_name: 'Doe',
      employee_email: 'jane@acme.com',
    };
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ count: '1' }] })
      .mockResolvedValueOnce({ rows: [pending] });

    const result = await service.getPendingApprovals(42, 1, 20);

    expect(result.total).toBe(1);
    expect(result.data).toEqual([pending]);
    const [countSql, countParams] = mockPoolQuery.mock.calls[0]!;
    expect(countSql).toContain('pr.organization_id = $1');
    expect(countParams).toEqual([42]);
    const [dataSql, dataParams] = mockPoolQuery.mock.calls[1]!;
    expect(dataSql).toContain("pi.approval_status = 'pending_approval'");
    expect(dataParams).toEqual([42, 20, 0]);
  });
});

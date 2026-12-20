import { Request, Response } from 'express';
import { PayrollBonusController } from '../payrollBonusController.js';
import {
  bonusApprovalService,
  BonusApprovalError,
} from '../../services/bonusApprovalService.js';
import { PayrollBonusService } from '../../services/payrollBonusService.js';
import { PayrollAuditService } from '../../services/payrollAuditService.js';

jest.mock('../../config/database.js', () => ({
  pool: { query: jest.fn(), connect: jest.fn() },
  query: jest.fn(),
}));

jest.mock('../../services/tenantConfigService.js', () => ({
  __esModule: true,
  default: { getConfig: jest.fn(), setConfig: jest.fn() },
  TenantConfigService: class {},
}));

function makeReq(overrides: Record<string, any> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    ip: '127.0.0.1',
    user: { id: 77, organizationId: 42, role: 'EMPLOYER', email: 'approver@acme.com' },
    get: () => 'jest-agent',
    ...overrides,
  } as unknown as Request;
}

function makeRes(): Response & { status: jest.Mock; json: jest.Mock } {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('PayrollBonusController – approval endpoints', () => {
  it('returns the per-org approval settings', async () => {
    const settings = { enabled: true, threshold: 1000, approverEmails: [] };
    const getSettingsSpy = jest
      .spyOn(bonusApprovalService, 'getSettings')
      .mockResolvedValue(settings);
    const res = makeRes();

    await PayrollBonusController.getApprovalSettings(makeReq(), res);

    expect(getSettingsSpy).toHaveBeenCalledWith(42);
    expect(res.json).toHaveBeenCalledWith({ success: true, data: settings });
  });

  it('updates approval settings and maps validation errors to 400', async () => {
    const updateSpy = jest
      .spyOn(bonusApprovalService, 'updateSettings')
      .mockResolvedValueOnce({ enabled: true, threshold: 500, approverEmails: [] })
      .mockRejectedValueOnce(new BonusApprovalError('threshold must be a non-negative number or null', 400));

    const okRes = makeRes();
    await PayrollBonusController.updateApprovalSettings(
      makeReq({ body: { threshold: 500, approverEmails: ['boss@acme.com'] } }),
      okRes
    );

    expect(updateSpy).toHaveBeenCalledWith(42, {
      threshold: 500,
      approverEmails: ['boss@acme.com'],
    });
    expect(okRes.json).toHaveBeenCalledWith({
      success: true,
      data: { enabled: true, threshold: 500, approverEmails: [] },
    });

    const errRes = makeRes();
    await PayrollBonusController.updateApprovalSettings(
      makeReq({ body: { threshold: -1 } }),
      errRes
    );
    expect(errRes.status).toHaveBeenCalledWith(400);
  });

  it('lists pending approvals with pagination', async () => {
    const pendingSpy = jest
      .spyOn(bonusApprovalService, 'getPendingApprovals')
      .mockResolvedValue({ data: [], total: 0 });
    const res = makeRes();

    await PayrollBonusController.listPendingApprovals(
      makeReq({ query: { page: '2', limit: '10' } }),
      res
    );

    expect(pendingSpy).toHaveBeenCalledWith(42, 2, 10);
    expect(res.json).toHaveBeenCalledWith({ success: true, data: { data: [], total: 0 } });
  });

  it('approves a bonus item and returns the audit log id', async () => {
    const approveSpy = jest.spyOn(bonusApprovalService, 'approveItem').mockResolvedValue({
      item: { id: 500, approval_status: 'approved' } as any,
      auditLog: { id: 901 } as any,
    });
    const res = makeRes();

    await PayrollBonusController.approveBonusItem(
      makeReq({ params: { itemId: '500' } }),
      res
    );

    expect(approveSpy).toHaveBeenCalledWith(
      42,
      500,
      { type: 'user', id: '77', email: 'approver@acme.com' },
      { ipAddress: '127.0.0.1', userAgent: 'jest-agent' }
    );
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: { id: 500, approval_status: 'approved' },
      auditLogId: 901,
    });
  });

  it('maps approval conflicts to 409', async () => {
    jest
      .spyOn(bonusApprovalService, 'approveItem')
      .mockRejectedValue(new BonusApprovalError('Bonus item is not pending approval', 409));
    const res = makeRes();

    await PayrollBonusController.approveBonusItem(
      makeReq({ params: { itemId: '500' } }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ error: 'Bonus item is not pending approval' });
  });

  it('requires a rejection reason before calling the service', async () => {
    const rejectSpy = jest.spyOn(bonusApprovalService, 'rejectItem');
    const res = makeRes();

    await PayrollBonusController.rejectBonusItem(
      makeReq({ params: { itemId: '500' }, body: { reason: '  ' } }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    expect(rejectSpy).not.toHaveBeenCalled();
  });

  it('rejects a bonus item with the supplied reason', async () => {
    const rejectSpy = jest.spyOn(bonusApprovalService, 'rejectItem').mockResolvedValue({
      item: { id: 500, approval_status: 'rejected' } as any,
      auditLog: { id: 902 } as any,
    });
    const res = makeRes();

    await PayrollBonusController.rejectBonusItem(
      makeReq({ params: { itemId: '500' }, body: { reason: 'Not eligible' } }),
      res
    );

    expect(rejectSpy).toHaveBeenCalledWith(
      42,
      500,
      { type: 'user', id: '77', email: 'approver@acme.com' },
      'Not eligible',
      { ipAddress: '127.0.0.1', userAgent: 'jest-agent' }
    );
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: { id: 500, approval_status: 'rejected' },
      auditLogId: 902,
    });
  });
});

describe('PayrollBonusController – bonus submission uses approval workflow', () => {
  const run = {
    id: 100,
    organization_id: 42,
    asset_code: 'XLM',
    batch_id: 'BATCH-1',
    status: 'draft' as const,
  };

  it('returns pending_approval status and logs approval metadata on item_added', async () => {
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(run as any);
    const submitSpy = jest
      .spyOn(bonusApprovalService, 'submitBonusItem')
      .mockResolvedValue({
        item: {
          id: 501,
          payroll_run_id: 100,
          employee_id: 9,
          item_type: 'bonus',
          amount: '1500.0000000',
          status: 'pending',
          approval_status: 'pending_approval',
        } as any,
        approvalStatus: 'pending_approval',
        settings: { enabled: true, threshold: 1000, approverEmails: [] },
        notifications: [
          { email: 'boss@acme.com', success: true },
          { email: 'other@acme.com', success: false, error: 'failed' },
        ],
      });
    const auditSpy = jest
      .spyOn(PayrollAuditService, 'logItemAdded')
      .mockResolvedValue({ id: 1 } as any);
    const res = makeRes();

    await PayrollBonusController.addBonusItem(
      makeReq({
        body: {
          payrollRunId: 100,
          employeeId: 9,
          amount: '1500.0000000',
          description: 'Large bonus',
          metadata: 'note',
          bonusType: 'performance',
          performanceScore: 95,
        },
      }),
      res
    );

    expect(submitSpy).toHaveBeenCalledWith(42, {
      payroll_run_id: 100,
      employee_id: 9,
      amount: '1500.0000000',
      description: 'Large bonus',
      metadata: 'note',
      bonus_type: 'performance',
      performance_score: 95,
    });
    expect(auditSpy).toHaveBeenCalledWith(
      42,
      100,
      501,
      9,
      '1500.0000000',
      'XLM',
      { type: 'user', id: '77', email: 'approver@acme.com' },
      expect.objectContaining({
        itemType: 'bonus',
        approvalStatus: 'pending_approval',
        approvalThreshold: 1000,
      })
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        approvalStatus: 'pending_approval',
        approvalRequired: true,
        notificationsSent: 1,
      })
    );
  });

  it('returns pendingApprovalCount and notifications for batch bonuses', async () => {
    jest.spyOn(PayrollBonusService, 'getPayrollRunById').mockResolvedValue(run as any);
    const submitBatchSpy = jest
      .spyOn(bonusApprovalService, 'submitBatchBonusItems')
      .mockResolvedValue({
        items: [
          {
            id: 601,
            payroll_run_id: 100,
            employee_id: 1,
            item_type: 'bonus',
            amount: '2000',
            status: 'pending',
            approval_status: 'pending_approval',
          } as any,
        ],
        settings: { enabled: true, threshold: 1000, approverEmails: [] },
        pendingCount: 1,
        notifications: [{ email: 'boss@acme.com', success: true }],
      });
    const auditSpy = jest
      .spyOn(PayrollAuditService, 'logItemAdded')
      .mockResolvedValue({ id: 2 } as any);
    const res = makeRes();

    await PayrollBonusController.addBatchBonusItems(
      makeReq({
        body: {
          payrollRunId: 100,
          items: [{ employeeId: 1, amount: '2000', description: 'Big bonus' }],
        },
      }),
      res
    );

    expect(submitBatchSpy).toHaveBeenCalledWith(42, 100, [
      {
        employee_id: 1,
        amount: '2000',
        description: 'Big bonus',
        metadata: undefined,
        bonus_type: undefined,
        performance_score: undefined,
      },
    ]);
    expect(auditSpy).toHaveBeenCalledWith(
      42,
      100,
      601,
      1,
      '2000',
      'XLM',
      { type: 'user', id: '77', email: 'approver@acme.com' },
      expect.objectContaining({
        approvalStatus: 'pending_approval',
        approvalThreshold: 1000,
      })
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        count: 1,
        pendingApprovalCount: 1,
        notificationsSent: 1,
      })
    );
  });
});

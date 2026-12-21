import request from 'supertest';
import express from 'express';

jest.mock('../middlewares/auth.js', () => ({
  __esModule: true,
  authenticateJWT: (req: any, _res: any, next: any) => {
    req.user = { id: 1, organizationId: 42, role: 'EMPLOYER', email: 'admin@acme.com' };
    next();
  },
}));

jest.mock('../middlewares/rbac.js', () => ({
  __esModule: true,
  authorizeRoles: () => (_req: any, _res: any, next: any) => next(),
  isolateOrganization: (_req: any, _res: any, next: any) => next(),
}));

const mockVerifyOrganization = jest.fn();
jest.mock('../services/auditIntegrityService.js', () => {
  const tables = ['audit_logs', 'admin_audit_log', 'payroll_audit_logs', 'org_audit_log'];
  return {
    CHAINED_AUDIT_TABLES: tables,
    isChainedAuditTable: (value: string) => tables.includes(value),
    auditIntegrityService: {
      verifyOrganization: (...args: unknown[]) => mockVerifyOrganization(...args),
    },
  };
});

import auditIntegrityRoutes from '../routes/auditIntegrityRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/v1/audit-integrity', auditIntegrityRoutes);

describe('Audit Integrity Routes', () => {
  beforeEach(() => jest.clearAllMocks());

  it('verifies the authenticated organization by default', async () => {
    mockVerifyOrganization.mockResolvedValueOnce({
      organizationId: 42,
      valid: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      tables: [],
    });

    const res = await request(app).get('/api/v1/audit-integrity/verify');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.valid).toBe(true);
    expect(mockVerifyOrganization).toHaveBeenCalledWith(42, [
      'audit_logs',
      'admin_audit_log',
      'payroll_audit_logs',
      'org_audit_log',
    ]);
  });

  it('reports tampering with valid=false in the response', async () => {
    mockVerifyOrganization.mockResolvedValueOnce({
      organizationId: 42,
      valid: false,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      tables: [{ table: 'admin_audit_log', valid: false, rowsChecked: 2 }],
    });

    const res = await request(app).get('/api/v1/audit-integrity/verify');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.valid).toBe(false);
    expect(res.body.data.tables[0].valid).toBe(false);
  });

  it('accepts a single table filter', async () => {
    mockVerifyOrganization.mockResolvedValueOnce({
      organizationId: 42,
      valid: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      tables: [],
    });

    const res = await request(app).get(
      '/api/v1/audit-integrity/verify?table=payroll_audit_logs'
    );

    expect(res.status).toBe(200);
    expect(mockVerifyOrganization).toHaveBeenCalledWith(42, ['payroll_audit_logs']);
  });

  it('rejects unknown tables with 400', async () => {
    const res = await request(app).get(
      '/api/v1/audit-integrity/verify?table=transaction_audit_logs'
    );

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(mockVerifyOrganization).not.toHaveBeenCalled();
  });

  it('returns 500 on unexpected verification errors', async () => {
    mockVerifyOrganization.mockRejectedValueOnce(new Error('DB down'));

    const res = await request(app).get('/api/v1/audit-integrity/verify');

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
  });
});

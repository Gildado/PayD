import express, { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

const mockCheckTtls = jest.fn();
const mockQuery = jest.fn();
const mockDispatch = jest.fn();

jest.unstable_mockModule('../../middlewares/auth.js', () => ({
  default: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
jest.unstable_mockModule('../../middlewares/rbac.js', () => ({
  authorizeRoles: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  isolateOrganization: (req: Request, _res: Response, next: NextFunction) => {
    req.user = { id: 8, role: 'EMPLOYER', organizationId: 77 };
    next();
  },
}));
jest.unstable_mockModule('../../config/database.js', () => ({
  pool: { query: mockQuery },
}));
jest.unstable_mockModule('../../utils/storageRentMonitor.js', () => ({
  checkMultipleLedgerEntryTtls: mockCheckTtls,
}));
jest.unstable_mockModule('../../services/webhook.service.js', () => ({
  WEBHOOK_EVENTS: { STORAGE_RENT_EXPIRING: 'storage.rent.expiring' },
  WebhookService: { dispatch: mockDispatch },
}));

const { default: storageRentRoutes } = await import('../storageRentRoutes.js');

describe('storage rent API alerts', () => {
  const app = express();
  app.use(express.json());
  app.use('/storage-rent', storageRentRoutes);

  beforeEach(() => {
    mockCheckTtls.mockReset().mockResolvedValue([
      {
        contractLabel: 'contract:Admin',
        ledgerKeyXdr: 'AAAA==',
        currentLedger: 100,
        liveUntilLedgerSeq: 200,
        ledgersRemaining: 100,
        daysRemaining: 2,
        status: 'critical',
      },
    ]);
    mockQuery.mockReset().mockResolvedValue({ rows: [{ id: 1 }] });
    mockDispatch.mockReset().mockResolvedValue(undefined);
  });

  it('returns upcoming expiry data and dispatches a deduplicated notification', async () => {
    const body = {
      entries: [{ contractLabel: 'contract:Admin', ledgerKeyXdr: 'AAAA==' }],
      alertDays: 14,
    };

    const first = await request(app).post('/storage-rent/entries/check').send(body);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const second = await request(app).post('/storage-rent/entries/check').send(body);

    expect(first.status).toBe(200);
    expect(first.body.data[0].status).toBe('critical');
    expect(first.body.notificationsSent).toBe(1);
    expect(second.body.notificationsSent).toBe(0);
    expect(mockDispatch).toHaveBeenCalledTimes(1);
    expect(mockDispatch).toHaveBeenCalledWith(
      'storage.rent.expiring',
      77,
      expect.objectContaining({ contractLabel: 'contract:Admin' })
    );
  });
});

import { Router, Request, Response, NextFunction } from 'express';
import { rpc } from '@stellar/stellar-sdk';
import { z } from 'zod';
import { pool } from '../config/database.js';
import authenticateJWT from '../middlewares/auth.js';
import { authorizeRoles, isolateOrganization } from '../middlewares/rbac.js';
import { checkMultipleLedgerEntryTtls } from '../utils/storageRentMonitor.js';
import { WEBHOOK_EVENTS, WebhookService } from '../services/webhook.service.js';
import logger from '../utils/logger.js';

const router = Router();
const configuredAlertDays = z.coerce.number().int().positive().max(365).parse(
  process.env.STORAGE_RENT_ALERT_DAYS ?? '14'
);

const checkSchema = z.object({
  entries: z.array(
    z.object({
      contractLabel: z.string().min(1).max(100),
      ledgerKeyXdr: z.string().min(1).max(4096),
    })
  ).min(1).max(100),
  alertDays: z.number().int().positive().max(365).optional(),
  criticalDays: z.number().int().positive().max(365).optional(),
});

router.use(authenticateJWT);
router.use(authorizeRoles('EMPLOYER'));
router.use(isolateOrganization);

router.post(
  '/entries/check',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { entries, alertDays = configuredAlertDays, criticalDays } = checkSchema.parse(req.body);
      const organizationId = req.user?.organizationId;
      if (!organizationId) {
        res.status(403).json({ success: false, error: 'Organization is required' });
        return;
      }

      const server = new rpc.Server(
        (process.env.STELLAR_RPC_URL ?? 'https://soroban-testnet.stellar.org').replace(/\/+$/, ''),
        { allowHttp: false }
      );
      const results = await checkMultipleLedgerEntryTtls(server, entries, {
        watchDays: alertDays,
        ...(criticalDays === undefined ? {} : { criticalDays }),
      });

      let notificationsSent = 0;
      for (const result of results) {
        if (result.daysRemaining === null || result.daysRemaining > alertDays) continue;

        const inserted = await pool.query<{ id: number }>(
          `INSERT INTO storage_rent_alerts
             (organization_id, contract_label, ledger_key_xdr, live_until_ledger_seq)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (organization_id, contract_label, ledger_key_xdr, live_until_ledger_seq)
           DO NOTHING
           RETURNING id`,
          [
            organizationId,
            result.contractLabel,
            result.ledgerKeyXdr,
            result.liveUntilLedgerSeq,
          ]
        );

        if (inserted.rows.length === 0) continue;
        await WebhookService.dispatch(WEBHOOK_EVENTS.STORAGE_RENT_EXPIRING, organizationId, result);
        notificationsSent += 1;
      }

      res.status(200).json({ success: true, data: results, notificationsSent });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ success: false, error: 'Validation failed', details: error.issues });
        return;
      }
      logger.error('Failed to check storage rent expiry', { error });
      next(error);
    }
  }
);

export default router;

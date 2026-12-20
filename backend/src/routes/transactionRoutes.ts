import { Router, Request, Response } from 'express';
import { Keypair } from '@stellar/stellar-sdk';
import { TransactionController } from '../controllers/transactionController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles, isolateOrganization } from '../middlewares/rbac.js';
import { cacheResponse } from '../middlewares/cacheMiddleware.js';
import { StellarService, FeeBumpLimitError } from '../services/stellarService.js';
import { TransactionAuditService } from '../services/transactionAuditService.js';

const router = Router();

/**
 * @swagger
 * tags:
 *   name: Transactions
 *   description: Transaction management with pagination
 */

/**
 * @swagger
 * /api/v1/transactions:
 *   get:
 *     summary: List transactions with pagination
 *     tags: [Transactions]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Success
 */
router.get(
  '/',
  authenticateJWT,
  isolateOrganization,
  cacheResponse({ ttlSeconds: 60, cacheControl: 'private, max-age=60' }),
  TransactionController.listTransactions
);

/**
 * POST /api/v1/transactions/fee-bump
 * Admin/employer path to fee-bump a stuck Stellar transaction while enforcing
 * max fee configuration and linking originalTxHash -> bumpTxHash in audit logs.
 */
router.post(
  '/fee-bump',
  authenticateJWT,
  authorizeRoles('EMPLOYER', 'ADMIN'),
  isolateOrganization,
  async (req: Request, res: Response) => {
    try {
      const { innerTxXdr, newFeeStroops, maxFeeStroops, reason } = req.body ?? {};
      if (typeof innerTxXdr !== 'string' || innerTxXdr.trim().length === 0) {
        return res.status(400).json({ error: 'innerTxXdr is required' });
      }

      const feeSourceSecret = process.env.STELLAR_FEE_BUMP_SECRET;
      if (!feeSourceSecret) {
        return res.status(503).json({
          error: 'Fee-bump signing account is not configured (STELLAR_FEE_BUMP_SECRET)',
        });
      }

      const feeSourceKeypair = Keypair.fromSecret(feeSourceSecret);
      const result = await StellarService.submitFeeBumpTransaction(
        innerTxXdr.trim(),
        feeSourceKeypair,
        {
          newFeeStroops: typeof newFeeStroops === 'number' ? newFeeStroops : undefined,
          maxFeeStroops: typeof maxFeeStroops === 'number' ? maxFeeStroops : undefined,
          reason: typeof reason === 'string' ? reason : 'admin_manual_fee_bump',
          organizationId: req.user?.organizationId,
          recordAudit: (entry) => TransactionAuditService.recordFeeBumpAudit(entry),
        }
      );

      return res.status(200).json({
        success: true,
        originalTxHash: result.originalTxHash,
        bumpTxHash: result.bumpTxHash,
        ledger: result.ledger,
        originalFeeStroops: result.originalFeeStroops,
        bumpedPerOpFeeStroops: result.bumpedPerOpFeeStroops,
        bumpedTotalFeeStroops: result.bumpedTotalFeeStroops,
        feeSource: result.feeSource,
      });
    } catch (error) {
      if (error instanceof FeeBumpLimitError) {
        return res.status(400).json({
          error: error.message,
          requestedFeeStroops: error.requestedFeeStroops,
          maxFeeStroops: error.maxFeeStroops,
        });
      }
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Fee-bump submission failed',
      });
    }
  }
);

export default router;

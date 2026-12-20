import { Router, Request, Response } from 'express';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles, isolateOrganization } from '../middlewares/rbac.js';
import {
  auditIntegrityService,
  CHAINED_AUDIT_TABLES,
  ChainedAuditTable,
  isChainedAuditTable,
} from '../services/auditIntegrityService.js';
import { apiErrorResponse, ErrorCodes } from '../utils/apiError.js';

const router = Router();

router.use(authenticateJWT);
router.use(authorizeRoles('EMPLOYER'));
router.use(isolateOrganization);

function parseRequestedTables(raw: unknown): ChainedAuditTable[] | null {
  if (raw === undefined || raw === null || raw === '') {
    return [...CHAINED_AUDIT_TABLES];
  }
  const values = Array.isArray(raw) ? raw : String(raw).split(',');
  const tables: ChainedAuditTable[] = [];
  for (const value of values) {
    const name = String(value).trim();
    if (!name) continue;
    if (!isChainedAuditTable(name)) return null;
    if (!tables.includes(name)) tables.push(name);
  }
  return tables.length > 0 ? tables : null;
}

/**
 * @swagger
 * tags:
 *   name: Audit Integrity
 *   description: Verification of audit-log hash chains
 */

/**
 * @swagger
 * /api/v1/audit-integrity/verify:
 *   get:
 *     summary: Verify the audit-log hash chain for the authenticated organization
 *     tags: [Audit Integrity]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: table
 *         schema:
 *           type: string
 *           enum: [audit_logs, admin_audit_log, payroll_audit_logs, org_audit_log]
 *         description: Optional single table (or comma-separated list) to verify
 *     responses:
 *       200:
 *         description: Verification result (data.valid is false when tampering is detected)
 *       400:
 *         description: Unknown audit table
 *       403:
 *         description: Forbidden
 */
router.get('/verify', async (req: Request, res: Response) => {
  try {
    const organizationId = req.user?.organizationId;
    if (!organizationId) {
      return res
        .status(403)
        .json(apiErrorResponse(ErrorCodes.FORBIDDEN, 'User is not associated with an organization'));
    }

    const tables = parseRequestedTables(req.query.table ?? req.query.tables);
    if (!tables) {
      return res
        .status(400)
        .json(
          apiErrorResponse(
            ErrorCodes.VALIDATION_ERROR,
            `Unknown audit table. Allowed: ${CHAINED_AUDIT_TABLES.join(', ')}`
          )
        );
    }

    const result = await auditIntegrityService.verifyOrganization(organizationId, tables);
    return res.status(200).json({ success: true, valid: result.valid, data: result });
  } catch (err) {
    console.error('[audit-integrity] verify error:', err);
    return res
      .status(500)
      .json(apiErrorResponse(ErrorCodes.INTERNAL_ERROR, 'Internal Server Error'));
  }
});

export default router;

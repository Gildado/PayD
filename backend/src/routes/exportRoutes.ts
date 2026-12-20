import { Request, Router } from 'express';
import { createReadStream } from 'fs';
import fs from 'fs/promises';
import { ExportController } from '../controllers/exportController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { exportDownloadAuth } from '../middlewares/exportDownloadAuth.js';
import { exportJobService } from '../services/exportJobService.js';
import { personalDataExportService } from '../services/personalDataExportService.js';
import logger from '../utils/logger.js';

const router = Router();

function exportRequestId(req: Request): string | undefined {
  const value = req.headers?.['x-request-id'];
  return typeof value === 'string' ? value.slice(0, 200) : undefined;
}

router.post('/personal-data', authenticateJWT, async (req, res) => {
  try {
    const result = await personalDataExportService.requestExport(req.user!.id, exportRequestId(req));
    res.status(202).json({
      exportId: result.exportId,
      status: result.status,
      expiresAt: result.expiresAt,
      statusUrl: `/api/v1/exports/personal-data/${result.exportId}`,
      downloadUrl: `/api/v1/exports/personal-data/${result.exportId}/download`,
    });
  } catch (error) {
    logger.error('Failed to queue personal data export', { userId: req.user?.id, error });
    res.status(503).json({ error: 'Unable to queue personal data export' });
  }
});

router.get('/personal-data/:exportId', authenticateJWT, async (req, res) => {
  try {
    const status = await personalDataExportService.getStatus(
      String(req.params.exportId),
      req.user!.id,
      exportRequestId(req)
    );
    if (!status) {
      res.status(404).json({ error: 'Export not found' });
      return;
    }
    res.json(status);
  } catch (error) {
    logger.error('Failed to read personal data export status', { userId: req.user?.id, error });
    res.status(500).json({ error: 'Unable to read export status' });
  }
});

router.get('/personal-data/:exportId/download', authenticateJWT, async (req, res) => {
  try {
    const result = await personalDataExportService.getDownload(
      String(req.params.exportId),
      req.user!.id,
      exportRequestId(req)
    );
    if (result.status === 'not_found') {
      res.status(404).json({ error: 'Export not found' });
      return;
    }
    if (result.status === 'expired') {
      res.status(410).json({ error: 'Export has expired' });
      return;
    }
    if (result.status === 'not_ready') {
      res.status(409).json({ error: 'Export is not ready', status: result.jobStatus });
      return;
    }
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="personal-data-${req.params.exportId}.json.gz"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(result.archive);
  } catch (error) {
    logger.error('Failed to download personal data export', { userId: req.user?.id, error });
    res.status(500).json({ error: 'Unable to download export' });
  }
});

/**
 * @swagger
 * tags:
 *   name: Exports
 *   description: Export receipts and payroll reports
 */

/**
 * @swagger
 * /api/v1/exports/receipt/{txHash}/pdf:
 *   get:
 *     summary: Export transaction receipt as PDF
 *     tags: [Exports]
 *     parameters:
 *       - in: path
 *         name: txHash
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: PDF file
 */
router.get('/receipt/:txHash/pdf', exportDownloadAuth('receipt'), ExportController.getReceiptPdf);

/**
 * @swagger
 * /api/v1/exports/payroll/{organizationPublicKey}/{batchId}/excel:
 *   get:
 *     summary: Export payroll report as Excel
 *     tags: [Exports]
 *     parameters:
 *       - in: path
 *         name: organizationPublicKey
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: batchId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Excel file
 */
router.get(
  '/payroll/:organizationPublicKey/:batchId/excel',
  exportDownloadAuth('payroll'),
  ExportController.getPayrollExcel
);

/**
 * @swagger
 * /api/v1/exports/payroll/{organizationPublicKey}/{batchId}/csv:
 *   get:
 *     summary: Export payroll report as CSV
 *     tags: [Exports]
 *     parameters:
 *       - in: path
 *         name: organizationPublicKey
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: batchId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: CSV file
 */
router.get(
  '/payroll/:organizationPublicKey/:batchId/csv',
  exportDownloadAuth('payroll'),
  ExportController.getPayrollCsv
);

/**
 * @swagger
 * /api/v1/exports/payroll/custom:
 *   post:
 *     summary: Export custom payroll report
 *     tags: [Exports]
 *     requestBody:
 *       required: true
 *     responses:
 *       200:
 *         description: File download
 */
router.post('/payroll/custom', authenticateJWT, ExportController.getCustomPayrollExport);

/**
 * @swagger
 * /api/v1/exports/payroll/stream-csv:
 *   post:
 *     summary: Stream large CSV export with progress
 *     tags: [Exports]
 *     requestBody:
 *       required: true
 *     responses:
 *       200:
 *         description: CSV file stream
 *       202:
 *         description: Export queued for async processing
 */
router.post('/payroll/stream-csv', authenticateJWT, ExportController.streamPayrollCsv);

/**
 * @swagger
 * /api/v1/exports/payroll-jobs/{jobId}:
 *   get:
 *     summary: Check async export job status
 *     tags: [Exports]
 */
router.get('/payroll-jobs/:jobId', authenticateJWT, ExportController.getPayrollExportJobStatus);

/**
 * @swagger
 * /api/v1/exports/payroll-jobs/{jobId}/cancel:
 *   post:
 *     summary: Cancel a pending or processing export job
 *     tags: [Exports]
 */
router.post(
  '/payroll-jobs/:jobId/cancel',
  authenticateJWT,
  ExportController.cancelPayrollExportJob
);

/**
 * @swagger
 * /api/v1/exports/payroll-jobs/{jobId}/download:
 *   get:
 *     summary: Download completed async export
 *     tags: [Exports]
 */
router.get(
  '/payroll-jobs/:jobId/download',
  authenticateJWT,
  ExportController.downloadPayrollExportJob
);

router.post('/payroll-jobs/excel', authenticateJWT, ExportController.startPayrollExcelJob);

router.post('/download-token', authenticateJWT, ExportController.issueDownloadToken);

/**
 * GET /api/v1/exports/csv-jobs/:jobId
 * Check async CSV export job status.
 */
router.get('/csv-jobs/:jobId', authenticateJWT, async (req, res) => {
  const jobId = String(req.params.jobId);
  const job = exportJobService.getJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  if (job.status === 'failed') {
    res.json({ status: job.status, error: job.error });
    return;
  }
  res.json({ status: job.status });
});

/**
 * GET /api/v1/exports/csv-jobs/:jobId/download
 * Download completed async CSV export.
 */
router.get('/csv-jobs/:jobId/download', authenticateJWT, async (req, res) => {
  const jobId = String(req.params.jobId);
  const job = exportJobService.getJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  if (job.status !== 'completed') {
    res.status(409).json({ error: 'Export not ready', status: job.status });
    return;
  }

  const filePath = await exportJobService.takeCompletedFile(jobId);
  if (!filePath) {
    res.status(404).json({ error: 'Export file no longer available' });
    return;
  }

  res.setHeader('Content-Type', job.contentType || 'text/csv');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${job.filename || `payroll-export-${jobId}.csv`}"`
  );

  const stream = createReadStream(filePath);
  stream.on('error', (err: Error) => {
    logger.error('csv export job download stream error', err);
    if (!res.headersSent) res.status(500).end();
  });
  res.on('finish', () => {
    void fs.unlink(filePath).catch(() => {});
  });
  stream.pipe(res);
});

export default router;

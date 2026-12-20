import { Worker, Job } from 'bullmq';
import {
  redisConnection,
  NOTIFICATION_QUEUE_NAME,
} from '../config/queue.js';
import { pool } from '../config/database.js';
import {
  getNotificationRateLimitConfig,
  getNotificationDigestConfig,
} from '../config/env.js';
import {
  AnyNotificationJobData,
  NotificationJobData,
  DigestNotificationJobData,
  ImmediateNotificationJobData,
} from '../services/notificationQueueService.js';
import { NotificationService } from '../services/notificationService.js';
import { DigestEventItem } from '../services/templateRenderer.js';
import { deadLetterQueueService } from '../services/deadLetterQueueService.js';
import { notificationDigestBatchesTotal } from '../utils/metrics.js';
import logger from '../utils/logger.js';

class NotificationWorker {
  private worker: Worker<AnyNotificationJobData>;
  private notificationService: NotificationService;

  constructor() {
    this.notificationService = new NotificationService();

    this.worker = new Worker<AnyNotificationJobData>(
      NOTIFICATION_QUEUE_NAME,
      async (job: Job<AnyNotificationJobData>) => {
        return this.processJob(job);
      },
      {
        connection: redisConnection,
        concurrency: 5, // Process up to 5 notifications concurrently
        limiter: getNotificationRateLimitConfig().email,
      }
    );

    this.worker.on('completed', (job) => {
      logger.info('Notification job completed', {
        jobId: job.id,
        jobName: job.name,
        employeeId: job.data.employeeId,
      });
    });

    this.worker.on('failed', async (job, error) => {
      if (!job) return;

      logger.error('Notification job failed', {
        jobId: job.id,
        jobName: job.name,
        employeeId: job.data.employeeId,
        attemptsMade: job.attemptsMade,
        maxAttempts: job.opts.attempts,
        error: error.message,
      });

      const maxAttempts = job.opts.attempts || 3;
      if ((job.attemptsMade || 0) >= maxAttempts) {
        await deadLetterQueueService.moveToDeadLetterQueue(
          NOTIFICATION_QUEUE_NAME,
          job,
          error,
        );
      }
    });

    logger.info('NotificationWorker initialized', {
      queueName: NOTIFICATION_QUEUE_NAME,
      concurrency: 5,
    });
  }

  async processJob(job: Job<AnyNotificationJobData>): Promise<void> {
    if (job.name === 'digest-notification') {
      return this.processDigestJob(job as Job<DigestNotificationJobData>);
    }

    if (job.name === 'immediate-notification') {
      return this.processImmediateJob(job as Job<ImmediateNotificationJobData>);
    }

    return this.processPaymentJob(job as Job<NotificationJobData>);
  }

  private async processImmediateJob(job: Job<ImmediateNotificationJobData>): Promise<void> {
    const { organizationId, employeeId, eventKey, title, message, actionUrl } = job.data;

    logger.info('Processing immediate notification job', {
      jobId: job.id,
      eventKey,
      employeeId,
      organizationId,
      attemptsMade: job.attemptsMade,
    });

    const result = await this.notificationService.sendWorkflowNotification({
      organizationId,
      employeeId,
      eventKey,
      title,
      message,
      actionUrl,
    });

    // Do not retry when address is intentionally suppressed (#2033)
    if (!result.success && !result.suppressed) {
      throw new Error(result.error || 'Immediate notification delivery failed');
    }
  }

  private async processDigestJob(job: Job<DigestNotificationJobData>): Promise<void> {
    const { batchId, organizationId, employeeId, category } = job.data;

    logger.info('Processing digest notification job', {
      jobId: job.id,
      batchId,
      category,
      employeeId,
      organizationId,
      attemptsMade: job.attemptsMade,
    });

    // Atomically claim the batch so concurrent workers never generate duplicate digests.
    // On BullMQ retry (attemptsMade > 0), also allow reclaiming a previously failed batch.
    const claimResult = await pool.query(
      `UPDATE notification_digest_batches
       SET status = 'processing', updated_at = NOW()
       WHERE id = $1
         AND (status = 'open' OR ($2 > 0 AND status IN ('failed', 'processing')))
       RETURNING id, organization_id, employee_id, category, resource_key, window_start, window_end`,
      [batchId, job.attemptsMade || 0]
    );

    if (claimResult.rows.length === 0) {
      logger.info('Digest batch already claimed or delivered; skipping duplicate execution', {
        jobId: job.id,
        batchId,
      });
      return;
    }

    const batch = claimResult.rows[0];
    notificationDigestBatchesTotal.inc({ category: batch.category, status: 'flushed' });

    try {
      const eventsResult = await pool.query(
        `SELECT event_type, resource_name, resource_url, summary, occurred_at
         FROM notification_digest_events
         WHERE batch_id = $1
         ORDER BY occurred_at DESC`,
        [batchId]
      );

      const events = eventsResult.rows;
      if (events.length === 0) {
        await pool.query(
          `UPDATE notification_digest_batches
           SET status = 'delivered', delivered_at = NOW(), updated_at = NOW()
           WHERE id = $1`,
          [batchId]
        );
        return;
      }

      const { maxItemsPerDigest } = getNotificationDigestConfig();
      const eventTypeCounts: Record<string, number> = {};
      for (const evt of events) {
        const typeKey = evt.event_type || 'notification';
        eventTypeCounts[typeKey] = (eventTypeCounts[typeKey] || 0) + 1;
      }

      const baseAppUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
      const visibleEvents = events.slice(0, maxItemsPerDigest);
      const omittedCount = Math.max(0, events.length - visibleEvents.length);

      const items: DigestEventItem[] = visibleEvents.map((evt) => ({
        summary: evt.summary,
        resourceName: evt.resource_name || undefined,
        resourceUrl: evt.resource_url || undefined,
        eventType: evt.event_type || undefined,
        occurredAt: evt.occurred_at ? new Date(evt.occurred_at).toISOString() : undefined,
      }));

      const actionUrl = batch.resource_key
        ? `${baseAppUrl}/notifications?category=${encodeURIComponent(batch.category)}&resource=${encodeURIComponent(batch.resource_key)}`
        : `${baseAppUrl}/notifications?category=${encodeURIComponent(batch.category)}`;

      const result = await this.notificationService.sendDigestNotification({
        batchId,
        organizationId: batch.organization_id,
        employeeId: batch.employee_id,
        category: batch.category,
        totalEvents: events.length,
        eventTypeCounts,
        items,
        omittedCount,
        windowStart: new Date(batch.window_start).toISOString(),
        windowEnd: new Date(batch.window_end).toISOString(),
        actionUrl,
      });

      // Treat suppressed email as terminal (do not retry); fail only on genuine delivery failure
      const emailHandled = result.email.success || Boolean(result.email.suppressed);
      if (!emailHandled && !result.push.success) {
        throw new Error(
          `Digest delivery failed. Email: ${result.email.error}, Push: ${result.push.error}`
        );
      }

      await pool.query(
        `UPDATE notification_digest_batches
         SET status = 'delivered', delivered_at = NOW(), error_message = NULL, updated_at = NOW()
         WHERE id = $1`,
        [batchId]
      );

      notificationDigestBatchesTotal.inc({ category: batch.category, status: 'delivered' });

      logger.info('Digest notification batch delivered', {
        jobId: job.id,
        batchId,
        category: batch.category,
        totalEvents: events.length,
        emailSuccess: result.email.success,
        emailSuppressed: Boolean(result.email.suppressed),
        pushSuccess: result.push.success,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      await pool.query(
        `UPDATE notification_digest_batches
         SET status = 'failed', error_message = $2, updated_at = NOW()
         WHERE id = $1`,
        [batchId, errorMessage]
      );
      notificationDigestBatchesTotal.inc({ category: batch.category, status: 'failed' });

      logger.error('Digest notification batch processing failed', {
        jobId: job.id,
        batchId,
        category: batch.category,
        error: errorMessage,
      });
      throw error;
    }
  }

  private async processPaymentJob(job: Job<NotificationJobData>): Promise<void> {
    const { transactionId, transactionHash, employeeId, organizationId, amount, assetCode, timestamp } = job.data;

    logger.info('Processing notification job', {
      jobId: job.id,
      transactionId,
      employeeId,
      organizationId,
      attemptsMade: job.attemptsMade,
    });

    try {
      // Send notification
      const result = await this.notificationService.sendPaymentNotification({
        organizationId,
        employeeId,
        transactionId,
        transactionHash,
        amount,
        assetCode,
        timestamp,
      });

      // Check if both email and push failed (do not retry if email was intentionally suppressed)
      const emailHandled = result.email.success || Boolean(result.email.suppressed);
      if (!emailHandled && !result.push.success) {
        throw new Error(
          `Both email and push notifications failed. Email: ${result.email.error}, Push: ${result.push.error}`
        );
      }

      // Log partial success
      if (!result.email.success) {
        logger.warn('Email notification not delivered but push succeeded or email was suppressed', {
          jobId: job.id,
          transactionId,
          employeeId,
          emailSuppressed: Boolean(result.email.suppressed),
          emailError: result.email.error,
        });
      }

      if (!result.push.success) {
        logger.warn('Push notification failed but email succeeded', {
          jobId: job.id,
          transactionId,
          employeeId,
          pushError: result.push.error,
        });
      }

      logger.info('Notification job processed successfully', {
        jobId: job.id,
        transactionId,
        employeeId,
        emailSuccess: result.email.success,
        pushSuccess: result.push.success,
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';

      logger.error('Notification job processing error', {
        jobId: job.id,
        transactionId,
        employeeId,
        organizationId,
        attemptsMade: job.attemptsMade,
        error: errorMessage,
      });

      // Re-throw to trigger retry
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.worker.close();
    logger.info('NotificationWorker closed');
  }
}

// Create and export worker instance
export const notificationWorker = new NotificationWorker();

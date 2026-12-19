import crypto from 'crypto';
import { Queue } from 'bullmq';
import {
  redisConnection,
  NOTIFICATION_QUEUE_NAME,
  notificationQueueConfig,
} from '../config/queue.js';
import { pool } from '../config/database.js';
import { getNotificationDigestConfig } from '../config/env.js';
import { notificationDigestBatchesTotal } from '../utils/metrics.js';
import logger from '../utils/logger.js';

export interface NotificationJobData {
  transactionId: number;
  transactionHash: string;
  employeeId: number;
  organizationId: number;
  amount: string;
  assetCode: string;
  timestamp: string;
}

export interface DigestNotificationJobData {
  batchId: string;
  organizationId: number;
  employeeId: number;
  category: string;
  resourceKey?: string | null;
}

export interface ImmediateNotificationJobData {
  organizationId: number;
  employeeId: number;
  eventKey: string;
  title: string;
  message: string;
  actionUrl?: string;
}

export type AnyNotificationJobData =
  | NotificationJobData
  | DigestNotificationJobData
  | ImmediateNotificationJobData;

export type NotificationPriority = 'high' | 'normal' | 'low';

export interface DigestableNotificationInput {
  /** Unique event identifier for deduplication; generated deterministically if omitted. */
  eventId?: string;
  organizationId: number;
  employeeId: number;
  category: string;
  eventType: string;
  resourceKey?: string;
  resourceName?: string;
  resourceUrl?: string;
  title: string;
  summary: string;
  payload?: Record<string, unknown>;
  priority?: NotificationPriority;
  /** Set to true to bypass digest batching and deliver immediately. */
  immediate?: boolean;
  occurredAt?: Date;
}

export interface DigestEnqueueResult {
  batched: boolean;
  duplicate?: boolean;
  batchId?: string;
  groupKey?: string;
  windowEnd?: Date;
  jobId?: string;
}

/**
 * Categories that are security-sensitive or time-critical and must NEVER be
 * delayed in a digest batch.
 */
export const NON_BATCHABLE_CATEGORIES = new Set<string>([
  'security',
  'auth',
  'lockout',
  'verification',
  'urgent',
  'critical',
]);

/**
 * High-volume categories eligible for digest batching.
 */
export const BATCHABLE_CATEGORIES = new Set<string>([
  'payment',
  'payroll',
  'workflow',
  'report',
  'activity',
  'general',
]);

const bullMqPriorityByNotificationPriority: Record<NotificationPriority, number> = {
  high: 1,
  normal: 5,
  low: 10,
};

export const notificationPriorityToBullMqPriority = (
  priority: NotificationPriority
): number => bullMqPriorityByNotificationPriority[priority];

/**
 * Builds a deterministic grouping key isolating recipient, organization,
 * notification category, and optional resource so unrelated recipients or
 * categories are never merged.
 */
export function buildDigestGroupKey(params: {
  organizationId: number;
  employeeId: number;
  category: string;
  resourceKey?: string | null;
}): string {
  const normalizedCategory = params.category.trim().toLowerCase();
  const normalizedResource = params.resourceKey?.trim() || 'all';
  return `org:${params.organizationId}:emp:${params.employeeId}:cat:${normalizedCategory}:res:${normalizedResource}`;
}

/**
 * Determines whether a notification is eligible for digest batching.
 */
export function isDigestEligible(input: DigestableNotificationInput): boolean {
  const digestConfig = getNotificationDigestConfig();
  if (!digestConfig.enabled) {
    return false;
  }

  if (input.immediate || input.priority === 'high') {
    return false;
  }

  const category = input.category.trim().toLowerCase();
  if (NON_BATCHABLE_CATEGORIES.has(category)) {
    return false;
  }

  return BATCHABLE_CATEGORIES.has(category);
}

export class NotificationQueueService {
  private queue: Queue<AnyNotificationJobData>;

  constructor() {
    this.queue = new Queue<AnyNotificationJobData>(
      NOTIFICATION_QUEUE_NAME,
      {
        connection: redisConnection,
        defaultJobOptions: notificationQueueConfig,
      }
    );

    logger.info('NotificationQueueService initialized', {
      queueName: NOTIFICATION_QUEUE_NAME,
    });
  }

  async enqueuePaymentNotification(
    data: NotificationJobData,
    priority: NotificationPriority = 'normal'
  ): Promise<void> {
    try {
      const job = await this.queue.add('payment-notification', data, {
        attempts: notificationQueueConfig.attempts,
        backoff: notificationQueueConfig.backoff,
        priority: notificationPriorityToBullMqPriority(priority),
      });

      logger.info('Payment notification job enqueued', {
        jobId: job.id,
        priority,
        transactionId: data.transactionId,
        employeeId: data.employeeId,
        organizationId: data.organizationId,
      });
    } catch (error) {
      logger.error('Failed to enqueue payment notification', {
        transactionId: data.transactionId,
        employeeId: data.employeeId,
        organizationId: data.organizationId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  }

  /**
   * Enqueues a notification using configurable digest batching when eligible,
   * or delivers immediately for security-sensitive, time-critical, high-priority,
   * or non-batchable notifications (#2032).
   */
  async enqueueDigestableNotification(
    input: DigestableNotificationInput
  ): Promise<DigestEnqueueResult> {
    const priority: NotificationPriority = input.priority ?? 'normal';
    const normalizedCategory = input.category.trim().toLowerCase();

    if (!isDigestEligible(input)) {
      const eventKey =
        input.eventId ||
        `imm:${input.organizationId}:${input.employeeId}:${normalizedCategory}:${Date.now()}`;
      const job = await this.queue.add(
        'immediate-notification',
        {
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          eventKey,
          title: input.title,
          message: input.summary,
          actionUrl: input.resourceUrl,
        },
        {
          attempts: notificationQueueConfig.attempts,
          backoff: notificationQueueConfig.backoff,
          priority: notificationPriorityToBullMqPriority(priority),
          ...(input.eventId ? { jobId: `immediate-${input.eventId}` } : {}),
        }
      );

      logger.info('Immediate notification job enqueued (not digest-eligible)', {
        jobId: job.id,
        category: normalizedCategory,
        priority,
        employeeId: input.employeeId,
        organizationId: input.organizationId,
      });

      return {
        batched: false,
        jobId: job.id,
      };
    }

    const digestConfig = getNotificationDigestConfig();
    const groupKey = buildDigestGroupKey({
      organizationId: input.organizationId,
      employeeId: input.employeeId,
      category: normalizedCategory,
      resourceKey: input.resourceKey,
    });
    const occurredAt = input.occurredAt ?? new Date();
    const eventId =
      input.eventId ||
      crypto
        .createHash('sha256')
        .update(
          JSON.stringify([
            groupKey,
            input.eventType,
            input.resourceName ?? '',
            input.summary,
            occurredAt.toISOString(),
          ])
        )
        .digest('hex');

    const client = await pool.connect();
    let batchId: string;
    let windowEnd: Date;
    let createdNewBatch = false;
    let isDuplicate = false;

    try {
      await client.query('BEGIN');

      // Find or atomically create the single open batch for this group_key
      const proposedWindowEnd = new Date(Date.now() + digestConfig.windowMs);
      const insertBatchResult = await client.query(
        `INSERT INTO notification_digest_batches (
           group_key, organization_id, employee_id, category, resource_key, status, window_start, window_end
         )
         VALUES ($1, $2, $3, $4, $5, 'open', NOW(), $6)
         ON CONFLICT (group_key) WHERE status = 'open' DO NOTHING
         RETURNING id, window_end`,
        [
          groupKey,
          input.organizationId,
          input.employeeId,
          normalizedCategory,
          input.resourceKey ?? null,
          proposedWindowEnd,
        ]
      );

      if (insertBatchResult.rows.length > 0) {
        batchId = insertBatchResult.rows[0].id;
        windowEnd = new Date(insertBatchResult.rows[0].window_end);
        createdNewBatch = true;
      } else {
        const existingBatch = await client.query(
          `SELECT id, window_end
           FROM notification_digest_batches
           WHERE group_key = $1 AND status = 'open'
           FOR UPDATE`,
          [groupKey]
        );
        batchId = existingBatch.rows[0].id;
        windowEnd = new Date(existingBatch.rows[0].window_end);
      }

      // Insert event idempotently (deduplicate by event_id)
      const insertEventResult = await client.query(
        `INSERT INTO notification_digest_events (
           batch_id, event_id, event_type, resource_name, resource_url, summary, payload, occurred_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING id`,
        [
          batchId,
          eventId,
          input.eventType,
          input.resourceName ?? null,
          input.resourceUrl ?? null,
          input.summary,
          JSON.stringify(input.payload ?? {}),
          occurredAt,
        ]
      );

      if (insertEventResult.rows.length === 0) {
        isDuplicate = true;
      } else {
        await client.query(
          `UPDATE notification_digest_batches
           SET event_count = event_count + 1, updated_at = NOW()
           WHERE id = $1`,
          [batchId]
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Failed to persist digest notification event', {
        groupKey,
        employeeId: input.employeeId,
        organizationId: input.organizationId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    } finally {
      client.release();
    }

    if (isDuplicate) {
      logger.info('Duplicate digest notification event ignored', {
        batchId,
        eventId,
        category: normalizedCategory,
      });
      return {
        batched: true,
        duplicate: true,
        batchId,
        groupKey,
        windowEnd,
      };
    }

    if (createdNewBatch) {
      notificationDigestBatchesTotal.inc({
        category: normalizedCategory,
        status: 'queued',
      });
    }

    // Schedule a single delayed flush job deduplicated by deterministic jobId
    const delayMs = Math.max(0, windowEnd.getTime() - Date.now());
    const jobId = `digest-${batchId}`;
    await this.queue.add(
      'digest-notification',
      {
        batchId,
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        category: normalizedCategory,
        resourceKey: input.resourceKey ?? null,
      },
      {
        jobId,
        delay: delayMs,
        attempts: notificationQueueConfig.attempts,
        backoff: notificationQueueConfig.backoff,
        priority: notificationPriorityToBullMqPriority(priority),
      }
    );

    logger.info('Notification added to digest batch', {
      batchId,
      jobId,
      category: normalizedCategory,
      employeeId: input.employeeId,
      organizationId: input.organizationId,
      delayMs,
      createdNewBatch,
    });

    return {
      batched: true,
      duplicate: false,
      batchId,
      groupKey,
      windowEnd,
      jobId,
    };
  }

  /**
   * Re-schedules any open digest batches whose window has already elapsed
   * (e.g. after a worker restart) so persisted events are never lost.
   */
  async flushDueDigestBatches(): Promise<number> {
    const result = await pool.query(
      `SELECT id, organization_id, employee_id, category, resource_key
       FROM notification_digest_batches
       WHERE status = 'open' AND window_end <= NOW() AND event_count > 0
       ORDER BY window_end ASC
       LIMIT 100`
    );

    let scheduled = 0;
    for (const row of result.rows) {
      await this.queue.add(
        'digest-notification',
        {
          batchId: row.id,
          organizationId: row.organization_id,
          employeeId: row.employee_id,
          category: row.category,
          resourceKey: row.resource_key,
        },
        {
          jobId: `digest-${row.id}`,
          delay: 0,
          attempts: notificationQueueConfig.attempts,
          backoff: notificationQueueConfig.backoff,
        }
      );
      scheduled += 1;
    }

    if (scheduled > 0) {
      logger.info('Scheduled due notification digest batches for recovery flush', {
        scheduled,
      });
    }

    return scheduled;
  }

  async getJobStatus(jobId: string): Promise<{
    id: string;
    state: string;
    progress: number;
    attemptsMade: number;
    failedReason?: string;
  } | null> {
    try {
      const job = await this.queue.getJob(jobId);

      if (!job) {
        return null;
      }

      const state = await job.getState();

      return {
        id: job.id || jobId,
        state,
        progress: job.progress as number,
        attemptsMade: job.attemptsMade,
        failedReason: job.failedReason,
      };
    } catch (error) {
      logger.error('Failed to get job status', {
        jobId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
    logger.info('NotificationQueueService closed');
  }
}

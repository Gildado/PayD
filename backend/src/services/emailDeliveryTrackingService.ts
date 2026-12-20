/**
 * Email Delivery Tracking & Suppression Service (#1050, #2033)
 *
 * Implements email delivery tracking, open/click tracking, bounce/complaint
 * handling, and a persistent suppression list with administrative override
 * audit trails for all transactional emails (notifications, alerts, reports).
 */

import { pool } from '../config/database.js';
import { getEmailSuppressionConfig } from '../config/env.js';
import logger from '../utils/logger.js';
import { emailSuppressionEventsTotal } from '../utils/metrics.js';
import { Counter, Gauge } from 'prom-client';

// Email delivery status
export enum EmailDeliveryStatus {
  SENT = 'sent',
  DELIVERED = 'delivered',
  OPENED = 'opened',
  CLICKED = 'clicked',
  BOUNCED = 'bounced',
  COMPLAINED = 'complained',
  FAILED = 'failed',
}

// Bounce types
export enum BounceType {
  HARD = 'hard',
  SOFT = 'soft',
}

export type SuppressionStatus = 'active' | 'tracking' | 'overridden';
export type SuppressionEventType = 'hard_bounce' | 'soft_bounce' | 'complaint' | 'manual';

export interface EmailSuppressionEntry {
  id: string;
  normalizedEmail: string;
  status: SuppressionStatus;
  suppressionReason: string;
  eventType: SuppressionEventType;
  provider: 'sendgrid' | 'resend' | 'manual' | null;
  softBounceCount: number;
  firstEventAt: Date;
  lastEventAt: Date;
  suppressedAt: Date | null;
  overriddenAt: Date | null;
  overriddenBy: string | null;
  overrideReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EmailSuppressionAuditEvent {
  id: string;
  normalizedEmail: string;
  eventKey: string | null;
  eventType: 'hard_bounce' | 'soft_bounce' | 'complaint' | 'override' | 'manual_suppress';
  provider: string | null;
  messageId: string | null;
  reason: string | null;
  actorId: string | null;
  eventTimestamp: Date;
  metadata: Record<string, any>;
  createdAt: Date;
}

export interface SuppressionCheckResult {
  suppressed: boolean;
  reason?: string;
  eventType?: SuppressionEventType;
}

/**
 * Normalizes an email address consistently for suppression storage and lookup.
 */
export function normalizeEmailAddress(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Redacts the local-part of an email address for safe structured logging.
 */
export function redactEmailAddress(email: string): string {
  const normalized = normalizeEmailAddress(email);
  const atIndex = normalized.indexOf('@');
  if (atIndex === -1) {
    return '***';
  }
  return `***@${normalized.slice(atIndex + 1) || '***'}`;
}

// Prometheus Metrics
export const emailDeliveryCounter = new Counter({
  name: 'payd_email_delivery_total',
  help: 'Total number of emails by delivery status',
  labelNames: ['status', 'provider'],
});

export const emailBounceCounter = new Counter({
  name: 'payd_email_bounces_total',
  help: 'Total number of email bounces',
  labelNames: ['bounce_type', 'provider'],
});

export const emailDeliveryRateGauge = new Gauge({
  name: 'payd_email_delivery_rate',
  help: 'Email delivery rate (delivered / sent)',
  labelNames: ['provider'],
});

export const emailBounceRateGauge = new Gauge({
  name: 'payd_email_bounce_rate',
  help: 'Email bounce rate (bounced / sent)',
  labelNames: ['provider'],
});

export interface EmailDeliveryEvent {
  messageId: string;
  email: string;
  status: EmailDeliveryStatus;
  provider: 'sendgrid' | 'resend';
  bounceType?: BounceType;
  bounceReason?: string;
  eventId?: string;
  timestamp: Date;
  metadata?: Record<string, any>;
}

interface EmailDeliveryStats {
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  failed: number;
  deliveryRate: number;
  bounceRate: number;
}

export class EmailDeliveryTrackingService {
  private static instance: EmailDeliveryTrackingService;

  // Soft bounce retry configuration
  private readonly SOFT_BOUNCE_MAX_RETRIES: number;
  private readonly SOFT_BOUNCE_RETRY_DELAY_MS = [
    5 * 60 * 1000, // 5 minutes
    30 * 60 * 1000, // 30 minutes
    2 * 60 * 60 * 1000, // 2 hours
  ];

  private constructor() {
    this.SOFT_BOUNCE_MAX_RETRIES = getEmailSuppressionConfig().softBounceThreshold;

    // Initialize periodic metrics update
    const timer = setInterval(() => this.updateDeliveryMetrics(), 60000); // Every minute
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  static getInstance(): EmailDeliveryTrackingService {
    if (!EmailDeliveryTrackingService.instance) {
      EmailDeliveryTrackingService.instance = new EmailDeliveryTrackingService();
    }
    return EmailDeliveryTrackingService.instance;
  }

  getSoftBounceThreshold(): number {
    return this.SOFT_BOUNCE_MAX_RETRIES;
  }

  /**
   * Track email sent event
   */
  async trackEmailSent(
    messageId: string,
    email: string,
    provider: 'sendgrid' | 'resend',
    metadata?: Record<string, any>
  ): Promise<void> {
    const normalizedEmail = normalizeEmailAddress(email);
    try {
      await pool.query(
        `INSERT INTO email_delivery_logs (message_id, email, status, provider, metadata, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
         ON CONFLICT (message_id) DO UPDATE SET updated_at = NOW()`,
        [
          messageId,
          normalizedEmail,
          EmailDeliveryStatus.SENT,
          provider,
          JSON.stringify(metadata || {}),
        ]
      );

      emailDeliveryCounter.labels(EmailDeliveryStatus.SENT, provider).inc();

      logger.info('Email sent tracked', {
        messageId,
        email: redactEmailAddress(normalizedEmail),
        provider,
      });
    } catch (error) {
      logger.error('Failed to track email sent', {
        error,
        messageId,
        email: redactEmailAddress(normalizedEmail),
      });
    }
  }

  /**
   * Process email delivery webhook event (idempotent for bounce & complaint suppression)
   */
  async processDeliveryEvent(event: EmailDeliveryEvent): Promise<void> {
    const normalizedEmail = event.email ? normalizeEmailAddress(event.email) : '';
    const eventTimestamp =
      event.timestamp instanceof Date && !Number.isNaN(event.timestamp.getTime())
        ? event.timestamp
        : new Date();

    try {
      // Update delivery status in database
      await pool.query(
        `UPDATE email_delivery_logs 
         SET status = $1, bounce_type = $2, bounce_reason = $3, metadata = metadata || $4, updated_at = NOW()
         WHERE message_id = $5`,
        [
          event.status,
          event.bounceType || null,
          event.bounceReason || null,
          JSON.stringify({ ...event.metadata, last_event_at: eventTimestamp }),
          event.messageId,
        ]
      );

      // Update metrics
      emailDeliveryCounter.labels(event.status, event.provider).inc();

      // Handle bounces and complaints for suppression list
      if (event.status === EmailDeliveryStatus.BOUNCED && normalizedEmail) {
        await this.handleBounce({
          ...event,
          email: normalizedEmail,
          timestamp: eventTimestamp,
        });
      } else if (
        (event.status === EmailDeliveryStatus.COMPLAINED ||
          event.metadata?.complaint === true) &&
        normalizedEmail
      ) {
        await this.handleComplaint({
          ...event,
          email: normalizedEmail,
          timestamp: eventTimestamp,
        });
      }

      logger.info('Email delivery event processed', {
        messageId: event.messageId,
        status: event.status,
        provider: event.provider,
      });
    } catch (error) {
      logger.error('Failed to process delivery event', {
        error,
        messageId: event.messageId,
        status: event.status,
        provider: event.provider,
      });
    }
  }

  /**
   * Checks whether an email address is currently suppressed from delivery.
   * Safe against race conditions by querying the authoritative DB state directly.
   */
  async checkSuppression(email: string): Promise<SuppressionCheckResult> {
    if (!email || typeof email !== 'string') {
      return { suppressed: false };
    }

    const normalizedEmail = normalizeEmailAddress(email);
    try {
      const result = await pool.query(
        `SELECT status, suppression_reason, event_type
         FROM email_suppressions
         WHERE normalized_email = $1
         LIMIT 1`,
        [normalizedEmail]
      );

      if (result.rows.length > 0) {
        const row = result.rows[0];
        if (row.status === 'active') {
          return {
            suppressed: true,
            reason: row.suppression_reason,
            eventType: row.event_type as SuppressionEventType,
          };
        }
        if (row.status === 'overridden') {
          // Admin override explicitly permits delivery even if legacy invalid_emails has a row
          return { suppressed: false };
        }
      }

      // Legacy fallback check for rows in invalid_emails not yet in email_suppressions
      const legacyResult = await pool.query(
        'SELECT reason FROM invalid_emails WHERE LOWER(TRIM(email)) = $1 LIMIT 1',
        [normalizedEmail]
      );
      if (legacyResult.rows.length > 0) {
        return {
          suppressed: true,
          reason: legacyResult.rows[0].reason || 'Previously flagged invalid email',
          eventType: 'hard_bounce',
        };
      }

      return { suppressed: false };
    } catch (error) {
      logger.error('Failed to check email suppression status', {
        error: error instanceof Error ? error.message : 'Unknown error',
        email: redactEmailAddress(normalizedEmail),
      });
      return { suppressed: false };
    }
  }

  async isEmailSuppressed(email: string): Promise<boolean> {
    const check = await this.checkSuppression(email);
    return check.suppressed;
  }

  /**
   * Records a blocked send attempt in metrics and logs (without exposing raw email).
   */
  recordSuppressedSendBlocked(email: string, check: SuppressionCheckResult): void {
    const reason = check.eventType ?? 'hard_bounce';
    emailSuppressionEventsTotal.inc({ action: 'blocked_send', reason });
    logger.warn('Blocked email send to suppressed address', {
      email: redactEmailAddress(email),
      eventType: reason,
    });
  }

  /**
   * Administratively overrides an active suppression while preserving original
   * bounce/complaint history and writing an immutable audit event.
   */
  async overrideSuppression(
    email: string,
    adminActorId: string,
    overrideReason: string
  ): Promise<EmailSuppressionEntry | null> {
    const normalizedEmail = normalizeEmailAddress(email);
    const trimmedReason = overrideReason.trim();
    if (!trimmedReason) {
      throw new Error('Override reason is required');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const existing = await client.query(
        `SELECT * FROM email_suppressions WHERE normalized_email = $1 FOR UPDATE`,
        [normalizedEmail]
      );

      if (existing.rows.length === 0) {
        await client.query('ROLLBACK');
        return null;
      }

      const previousRow = existing.rows[0];

      const updated = await client.query(
        `UPDATE email_suppressions
         SET status = 'overridden',
             overridden_at = NOW(),
             overridden_by = $2,
             override_reason = $3,
             updated_at = NOW()
         WHERE normalized_email = $1
         RETURNING *`,
        [normalizedEmail, adminActorId, trimmedReason]
      );

      await client.query(
        `INSERT INTO email_suppression_events
           (normalized_email, event_type, provider, reason, actor_id, event_timestamp, metadata)
         VALUES ($1, 'override', 'manual', $2, $3, NOW(), $4)`,
        [
          normalizedEmail,
          trimmedReason,
          adminActorId,
          JSON.stringify({
            previous_status: previousRow.status,
            previous_event_type: previousRow.event_type,
            previous_soft_bounce_count: previousRow.soft_bounce_count,
          }),
        ]
      );

      // Re-enable employee email status if it was marked invalid
      await client.query(
        `UPDATE employees
         SET email_status = 'valid', email_invalid_reason = NULL, updated_at = NOW()
         WHERE LOWER(TRIM(email)) = $1`,
        [normalizedEmail]
      );

      await client.query('COMMIT');

      emailSuppressionEventsTotal.inc({
        action: 'overridden',
        reason: (previousRow.event_type as SuppressionEventType) || 'manual',
      });

      logger.info('Email suppression administratively overridden', {
        email: redactEmailAddress(normalizedEmail),
        actorId: adminActorId,
        previousEventType: previousRow.event_type,
      });

      return this.mapSuppressionRow(updated.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Failed to override email suppression', {
        error: error instanceof Error ? error.message : 'Unknown error',
        email: redactEmailAddress(normalizedEmail),
        actorId: adminActorId,
      });
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Retrieves the suppression record for a normalized email address.
   */
  async getSuppressionEntry(email: string): Promise<EmailSuppressionEntry | null> {
    const normalizedEmail = normalizeEmailAddress(email);
    const result = await pool.query(
      `SELECT * FROM email_suppressions WHERE normalized_email = $1 LIMIT 1`,
      [normalizedEmail]
    );
    if (result.rows.length === 0) {
      return null;
    }
    return this.mapSuppressionRow(result.rows[0]);
  }

  /**
   * Lists suppression entries with optional status filtering and pagination.
   */
  async listSuppressions(options?: {
    status?: SuppressionStatus;
    limit?: number;
    offset?: number;
  }): Promise<EmailSuppressionEntry[]> {
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
    const offset = Math.max(options?.offset ?? 0, 0);

    const result = options?.status
      ? await pool.query(
          `SELECT * FROM email_suppressions
           WHERE status = $1
           ORDER BY last_event_at DESC
           LIMIT $2 OFFSET $3`,
          [options.status, limit, offset]
        )
      : await pool.query(
          `SELECT * FROM email_suppressions
           ORDER BY last_event_at DESC
           LIMIT $1 OFFSET $2`,
          [limit, offset]
        );

    return result.rows.map((row) => this.mapSuppressionRow(row));
  }

  /**
   * Retrieves the append-only audit trail for an email address.
   */
  async getSuppressionAuditHistory(
    email: string,
    limit = 50
  ): Promise<EmailSuppressionAuditEvent[]> {
    const normalizedEmail = normalizeEmailAddress(email);
    const safeLimit = Math.min(Math.max(limit, 1), 200);
    const result = await pool.query(
      `SELECT * FROM email_suppression_events
       WHERE normalized_email = $1
       ORDER BY event_timestamp DESC, created_at DESC
       LIMIT $2`,
      [normalizedEmail, safeLimit]
    );

    return result.rows.map((row) => ({
      id: row.id,
      normalizedEmail: row.normalized_email,
      eventKey: row.event_key,
      eventType: row.event_type,
      provider: row.provider,
      messageId: row.message_id,
      reason: row.reason,
      actorId: row.actor_id,
      eventTimestamp: row.event_timestamp,
      metadata: row.metadata || {},
      createdAt: row.created_at,
    }));
  }

  /**
   * Handle email bounce (hard or soft)
   */
  private async handleBounce(event: EmailDeliveryEvent): Promise<void> {
    const bounceType = event.bounceType || BounceType.SOFT;
    const normalizedEmail = normalizeEmailAddress(event.email);
    const reason = event.bounceReason || (bounceType === BounceType.HARD ? 'Hard bounce' : 'Soft bounce');

    emailBounceCounter.labels(bounceType, event.provider).inc();

    if (bounceType === BounceType.HARD) {
      const eventKey = this.buildEventKey(event, 'hard_bounce');
      const recorded = await this.recordSuppressionEventIdempotent({
        normalizedEmail,
        eventKey,
        eventType: 'hard_bounce',
        provider: event.provider,
        messageId: event.messageId,
        reason,
        timestamp: event.timestamp,
        metadata: event.metadata,
      });

      if (!recorded) {
        logger.info('Duplicate hard bounce event ignored', {
          messageId: event.messageId,
          provider: event.provider,
        });
        return;
      }

      await this.upsertImmediateSuppression(
        normalizedEmail,
        'hard_bounce',
        reason,
        event.provider,
        event.timestamp
      );

      await this.flagEmailAsInvalid(normalizedEmail, reason);
      emailSuppressionEventsTotal.inc({ action: 'suppressed', reason: 'hard_bounce' });

      logger.warn('Email suppressed immediately due to hard bounce', {
        email: redactEmailAddress(normalizedEmail),
        provider: event.provider,
        messageId: event.messageId,
      });
      return;
    }

    // Soft bounce: record idempotently and increment soft-bounce counter up to threshold N
    const eventKey = this.buildEventKey(event, 'soft_bounce');
    const recorded = await this.recordSuppressionEventIdempotent({
      normalizedEmail,
      eventKey,
      eventType: 'soft_bounce',
      provider: event.provider,
      messageId: event.messageId,
      reason,
      timestamp: event.timestamp,
      metadata: event.metadata,
    });

    if (!recorded) {
      logger.info('Duplicate soft bounce event ignored', {
        messageId: event.messageId,
        provider: event.provider,
      });
      return;
    }

    const threshold = this.SOFT_BOUNCE_MAX_RETRIES;
    const upsertResult = await pool.query(
      `INSERT INTO email_suppressions (
         normalized_email,
         status,
         suppression_reason,
         event_type,
         provider,
         soft_bounce_count,
         first_event_at,
         last_event_at,
         suppressed_at,
         created_at,
         updated_at
       )
       VALUES (
         $1,
         CASE WHEN 1 >= $5 THEN 'active' ELSE 'tracking' END,
         $2,
         'soft_bounce',
         $3,
         1,
         $4,
         $4,
         CASE WHEN 1 >= $5 THEN $4 ELSE NULL END,
         NOW(),
         NOW()
       )
       ON CONFLICT (normalized_email) DO UPDATE SET
         soft_bounce_count = email_suppressions.soft_bounce_count + 1,
         suppression_reason = EXCLUDED.suppression_reason,
         event_type = CASE
           WHEN email_suppressions.status = 'active' THEN email_suppressions.event_type
           ELSE 'soft_bounce'
         END,
         provider = EXCLUDED.provider,
         last_event_at = GREATEST(email_suppressions.last_event_at, EXCLUDED.last_event_at),
         status = CASE
           WHEN email_suppressions.status = 'active' THEN 'active'
           WHEN email_suppressions.soft_bounce_count + 1 >= $5 THEN 'active'
           ELSE 'tracking'
         END,
         suppressed_at = CASE
           WHEN email_suppressions.status = 'active' THEN email_suppressions.suppressed_at
           WHEN email_suppressions.soft_bounce_count + 1 >= $5 THEN COALESCE(email_suppressions.suppressed_at, $4)
           ELSE email_suppressions.suppressed_at
         END,
         updated_at = NOW()
       RETURNING status, soft_bounce_count`,
      [normalizedEmail, reason, event.provider, event.timestamp, threshold]
    );

    const row = upsertResult.rows[0];
    if (row?.status === 'active' && row.soft_bounce_count >= threshold) {
      const thresholdReason = `Soft bounce threshold exceeded (${row.soft_bounce_count}/${threshold}): ${reason}`;
      await this.flagEmailAsInvalid(normalizedEmail, thresholdReason);
      emailSuppressionEventsTotal.inc({ action: 'suppressed', reason: 'soft_bounce' });

      logger.warn('Email suppressed after reaching soft bounce threshold', {
        email: redactEmailAddress(normalizedEmail),
        softBounceCount: row.soft_bounce_count,
        threshold,
        messageId: event.messageId,
      });
    } else {
      await this.scheduleSoftBounceRetry(event);

      logger.info('Soft bounce recorded; below suppression threshold, retry scheduled', {
        email: redactEmailAddress(normalizedEmail),
        softBounceCount: row?.soft_bounce_count ?? 1,
        threshold,
        messageId: event.messageId,
      });
    }
  }

  /**
   * Handle spam complaint event — suppress immediately.
   */
  private async handleComplaint(event: EmailDeliveryEvent): Promise<void> {
    const normalizedEmail = normalizeEmailAddress(event.email);
    const reason = event.bounceReason || 'Spam complaint';
    const eventKey = this.buildEventKey(event, 'complaint');

    const recorded = await this.recordSuppressionEventIdempotent({
      normalizedEmail,
      eventKey,
      eventType: 'complaint',
      provider: event.provider,
      messageId: event.messageId,
      reason,
      timestamp: event.timestamp,
      metadata: event.metadata,
    });

    if (!recorded) {
      logger.info('Duplicate complaint event ignored', {
        messageId: event.messageId,
        provider: event.provider,
      });
      return;
    }

    await this.upsertImmediateSuppression(
      normalizedEmail,
      'complaint',
      reason,
      event.provider,
      event.timestamp
    );

    await this.flagEmailAsInvalid(normalizedEmail, reason);
    emailSuppressionEventsTotal.inc({ action: 'suppressed', reason: 'complaint' });

    logger.warn('Email suppressed immediately due to spam complaint', {
      email: redactEmailAddress(normalizedEmail),
      provider: event.provider,
      messageId: event.messageId,
    });
  }

  private buildEventKey(event: EmailDeliveryEvent, eventType: string): string {
    if (event.eventId) {
      return `${event.provider}:${eventType}:${event.eventId}`;
    }
    const tsBucket = eventType === 'soft_bounce' ? `:${Math.floor(event.timestamp.getTime() / 1000)}` : '';
    return `${event.provider}:${event.messageId || 'no-msg'}:${eventType}${tsBucket}`;
  }

  private async recordSuppressionEventIdempotent(params: {
    normalizedEmail: string;
    eventKey: string;
    eventType: 'hard_bounce' | 'soft_bounce' | 'complaint';
    provider: 'sendgrid' | 'resend';
    messageId: string;
    reason: string;
    timestamp: Date;
    metadata?: Record<string, any>;
  }): Promise<boolean> {
    const result = await pool.query(
      `INSERT INTO email_suppression_events (
         normalized_email, event_key, event_type, provider, message_id, reason, event_timestamp, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id`,
      [
        params.normalizedEmail,
        params.eventKey,
        params.eventType,
        params.provider,
        params.messageId || null,
        params.reason,
        params.timestamp,
        JSON.stringify(params.metadata || {}),
      ]
    );
    return result.rows.length > 0;
  }

  private async upsertImmediateSuppression(
    normalizedEmail: string,
    eventType: 'hard_bounce' | 'complaint',
    reason: string,
    provider: 'sendgrid' | 'resend',
    timestamp: Date
  ): Promise<void> {
    await pool.query(
      `INSERT INTO email_suppressions (
         normalized_email,
         status,
         suppression_reason,
         event_type,
         provider,
         soft_bounce_count,
         first_event_at,
         last_event_at,
         suppressed_at,
         created_at,
         updated_at
       )
       VALUES ($1, 'active', $2, $3, $4, 0, $5, $5, $5, NOW(), NOW())
       ON CONFLICT (normalized_email) DO UPDATE SET
         status = 'active',
         suppression_reason = EXCLUDED.suppression_reason,
         event_type = EXCLUDED.event_type,
         provider = EXCLUDED.provider,
         last_event_at = GREATEST(email_suppressions.last_event_at, EXCLUDED.last_event_at),
         suppressed_at = $5,
         updated_at = NOW()`,
      [normalizedEmail, reason, eventType, provider, timestamp]
    );
  }

  /**
   * Flag email address as invalid (preserves legacy invalid_emails & employees.email_status behavior)
   */
  private async flagEmailAsInvalid(email: string, reason: string): Promise<void> {
    const normalizedEmail = normalizeEmailAddress(email);
    try {
      await pool.query(
        `INSERT INTO invalid_emails (email, reason, flagged_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (email) DO UPDATE SET reason = $2, flagged_at = NOW()`,
        [normalizedEmail, reason]
      );

      // Also update employee records if applicable
      await pool.query(
        `UPDATE employees 
         SET email_status = 'invalid', email_invalid_reason = $2, updated_at = NOW()
         WHERE LOWER(TRIM(email)) = $1`,
        [normalizedEmail, reason]
      );

      logger.warn('Email address flagged as invalid', {
        email: redactEmailAddress(normalizedEmail),
      });
    } catch (error) {
      logger.error('Failed to flag email as invalid', {
        error,
        email: redactEmailAddress(normalizedEmail),
      });
    }
  }

  /**
   * Schedule retry for soft bounce
   */
  private async scheduleSoftBounceRetry(event: EmailDeliveryEvent): Promise<void> {
    try {
      // Get retry count
      const retryResult = await pool.query(
        'SELECT retry_count FROM email_delivery_logs WHERE message_id = $1',
        [event.messageId]
      );

      const retryCount = retryResult.rows[0]?.retry_count || 0;

      if (retryCount >= this.SOFT_BOUNCE_MAX_RETRIES) {
        logger.warn('Max soft bounce retries exceeded', {
          messageId: event.messageId,
          email: redactEmailAddress(event.email),
          retries: retryCount,
        });
        return;
      }

      // Calculate retry delay
      const delayMs =
        this.SOFT_BOUNCE_RETRY_DELAY_MS[retryCount] ||
        this.SOFT_BOUNCE_RETRY_DELAY_MS[this.SOFT_BOUNCE_RETRY_DELAY_MS.length - 1];
      const retryAt = new Date(Date.now() + delayMs);

      // Update retry schedule
      await pool.query(
        `UPDATE email_delivery_logs 
         SET retry_count = retry_count + 1, retry_scheduled_at = $1, updated_at = NOW()
         WHERE message_id = $2`,
        [retryAt, event.messageId]
      );

      logger.info('Soft bounce retry scheduled', {
        messageId: event.messageId,
        email: redactEmailAddress(event.email),
        retryCount: retryCount + 1,
        retryAt: retryAt.toISOString(),
      });
    } catch (error) {
      logger.error('Failed to schedule soft bounce retry', {
        error,
        messageId: event.messageId,
      });
    }
  }

  /**
   * Check if email is valid (not suppressed / not flagged as invalid)
   */
  async isEmailValid(email: string): Promise<boolean> {
    return !(await this.isEmailSuppressed(email));
  }

  /**
   * Get delivery statistics
   */
  async getDeliveryStats(provider?: 'sendgrid' | 'resend'): Promise<EmailDeliveryStats> {
    try {
      const query = provider
        ? 'SELECT status, COUNT(*) as count FROM email_delivery_logs WHERE provider = $1 GROUP BY status'
        : 'SELECT status, COUNT(*) as count FROM email_delivery_logs GROUP BY status';

      const params = provider ? [provider] : [];
      const result = await pool.query(query, params);

      const stats: EmailDeliveryStats = {
        sent: 0,
        delivered: 0,
        opened: 0,
        clicked: 0,
        bounced: 0,
        failed: 0,
        deliveryRate: 0,
        bounceRate: 0,
      };

      result.rows.forEach((row) => {
        const count = parseInt(row.count);
        switch (row.status) {
          case EmailDeliveryStatus.SENT:
            stats.sent = count;
            break;
          case EmailDeliveryStatus.DELIVERED:
            stats.delivered = count;
            break;
          case EmailDeliveryStatus.OPENED:
            stats.opened = count;
            break;
          case EmailDeliveryStatus.CLICKED:
            stats.clicked = count;
            break;
          case EmailDeliveryStatus.BOUNCED:
            stats.bounced = count;
            break;
          case EmailDeliveryStatus.FAILED:
          case EmailDeliveryStatus.COMPLAINED:
            stats.failed += count;
            break;
        }
      });

      if (stats.sent > 0) {
        stats.deliveryRate = (stats.delivered / stats.sent) * 100;
        stats.bounceRate = (stats.bounced / stats.sent) * 100;
      }

      return stats;
    } catch (error) {
      logger.error('Failed to get delivery stats', { error });
      throw error;
    }
  }

  /**
   * Get delivery status by message ID (notification ID)
   */
  async getDeliveryStatusByMessageId(messageId: string): Promise<any | null> {
    try {
      const result = await pool.query(
        `SELECT message_id, email, status, provider, bounce_type, bounce_reason, retry_count, metadata, created_at, updated_at
         FROM email_delivery_logs
         WHERE message_id = $1`,
        [messageId]
      );
      return result.rows[0] || null;
    } catch (error) {
      logger.error('Failed to get delivery status by message ID', { error, messageId });
      throw error;
    }
  }

  /**
   * Get email activity for a specific employee
   */
  async getEmailActivity(email: string, limit = 50): Promise<any[]> {
    const normalizedEmail = normalizeEmailAddress(email);
    try {
      const result = await pool.query(
        `SELECT message_id, status, provider, bounce_type, bounce_reason, retry_count, created_at, updated_at
         FROM email_delivery_logs
         WHERE LOWER(TRIM(email)) = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [normalizedEmail, limit]
      );

      return result.rows;
    } catch (error) {
      logger.error('Failed to get email activity', {
        error,
        email: redactEmailAddress(normalizedEmail),
      });
      throw error;
    }
  }

  private mapSuppressionRow(row: any): EmailSuppressionEntry {
    return {
      id: row.id,
      normalizedEmail: row.normalized_email,
      status: row.status,
      suppressionReason: row.suppression_reason,
      eventType: row.event_type,
      provider: row.provider,
      softBounceCount: Number(row.soft_bounce_count ?? 0),
      firstEventAt: row.first_event_at,
      lastEventAt: row.last_event_at,
      suppressedAt: row.suppressed_at,
      overriddenAt: row.overridden_at,
      overriddenBy: row.overridden_by,
      overrideReason: row.override_reason,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Update delivery metrics for Prometheus
   */
  private async updateDeliveryMetrics(): Promise<void> {
    try {
      const providers: Array<'sendgrid' | 'resend'> = ['sendgrid', 'resend'];

      for (const provider of providers) {
        const stats = await this.getDeliveryStats(provider);

        emailDeliveryRateGauge.labels(provider).set(stats.deliveryRate);
        emailBounceRateGauge.labels(provider).set(stats.bounceRate);
      }
    } catch (error) {
      logger.error('Failed to update delivery metrics', { error });
    }
  }
}

export const emailDeliveryTracking = EmailDeliveryTrackingService.getInstance();

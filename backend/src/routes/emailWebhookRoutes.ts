/**
 * Email Delivery Webhook & Suppression Routes (#1050, #2033)
 *
 * Handles webhook events from email providers (SendGrid/Resend)
 * for delivery tracking, bounces, complaints, opens, and clicks,
 * plus administrative suppression list management and overrides.
 */

import express, { Request, Response } from 'express';
import logger from '../utils/logger.js';
import {
  emailDeliveryTracking,
  EmailDeliveryStatus,
  BounceType,
  SuppressionStatus,
} from '../services/emailDeliveryTrackingService.js';
import {
  verifySendGridWebhook,
  verifyResendWebhook,
} from '../middlewares/webhookSignatureMiddleware.js';
import { bodySizeLimit, BodySizeLimits } from '../middlewares/bodySizeLimitMiddleware.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { JWTPayload } from '../types/auth.js';

const router = express.Router();

type AdminUser = JWTPayload & { role: JWTPayload['role'] | 'admin' };

const isAdmin = (user?: AdminUser): boolean =>
  Boolean(user && (user.role === 'EMPLOYER' || user.role === 'admin'));

/**
 * SendGrid webhook endpoint
 * POST /webhooks/sendgrid/email-events
 */
router.post(
  '/sendgrid/email-events',
  ...bodySizeLimit(BodySizeLimits.STANDARD),
  verifySendGridWebhook,
  async (req: Request, res: Response) => {
    try {
      const events = Array.isArray(req.body) ? req.body : [req.body];

      logger.info('Received SendGrid webhook events', { eventCount: events.length });

      for (const event of events) {
        const messageId = event.sg_message_id || event['smtp-id'];
        const email = event.email;
        const eventType = event.event;
        const eventId = event.sg_event_id ? String(event.sg_event_id) : undefined;

        // Map SendGrid event types to our status enum
        let status: EmailDeliveryStatus;
        let bounceType: BounceType | undefined;
        let bounceReason: string | undefined;

        switch (eventType) {
          case 'delivered':
            status = EmailDeliveryStatus.DELIVERED;
            break;
          case 'open':
            status = EmailDeliveryStatus.OPENED;
            break;
          case 'click':
            status = EmailDeliveryStatus.CLICKED;
            break;
          case 'bounce': {
            status = EmailDeliveryStatus.BOUNCED;
            const statusCode = String(event.status || '');
            const isHardBounce =
              event.type === 'bounce' ||
              event.type === 'blocked' ||
              statusCode.startsWith('5.');
            bounceType = isHardBounce ? BounceType.HARD : BounceType.SOFT;
            bounceReason = event.reason;
            break;
          }
          case 'spamreport':
            status = EmailDeliveryStatus.COMPLAINED;
            bounceReason = event.reason || 'Spam complaint (SendGrid spamreport)';
            break;
          case 'deferred':
            // Temporary delivery deferral: track as soft bounce, never as hard bounce
            status = EmailDeliveryStatus.BOUNCED;
            bounceType = BounceType.SOFT;
            bounceReason = event.response || event.reason || 'Temporary deferral';
            break;
          case 'dropped':
            status = EmailDeliveryStatus.FAILED;
            bounceReason = event.reason;
            break;
          default:
            logger.warn('Unknown SendGrid event type', { eventType, messageId });
            continue;
        }

        await emailDeliveryTracking.processDeliveryEvent({
          messageId,
          email,
          status,
          provider: 'sendgrid',
          bounceType,
          bounceReason,
          eventId,
          timestamp: event.timestamp ? new Date(event.timestamp * 1000) : new Date(),
          metadata: {
            sendgrid_event: eventType,
            ip: event.ip,
            user_agent: event.useragent,
          },
        });
      }

      res.status(200).json({ received: events.length });
    } catch (error) {
      logger.error('Failed to process SendGrid webhook', { error });
      res.status(500).json({ error: 'Failed to process webhook' });
    }
  }
);

/**
 * Resend webhook endpoint
 * POST /webhooks/resend/email-events
 */
router.post(
  '/resend/email-events',
  ...bodySizeLimit(BodySizeLimits.STANDARD),
  verifyResendWebhook,
  async (req: Request, res: Response) => {
    try {
      const event = req.body;

      logger.info('Received Resend webhook event', { eventType: event.type });

      const messageId = event.data?.email_id || event.data?.id;
      const email = event.data?.to?.[0] || event.data?.email;
      const eventType = event.type;
      const eventId = event.id ? String(event.id) : undefined;

      let status: EmailDeliveryStatus;
      let bounceType: BounceType | undefined;
      let bounceReason: string | undefined;

      switch (eventType) {
        case 'email.delivered':
          status = EmailDeliveryStatus.DELIVERED;
          break;
        case 'email.opened':
          status = EmailDeliveryStatus.OPENED;
          break;
        case 'email.clicked':
          status = EmailDeliveryStatus.CLICKED;
          break;
        case 'email.bounced': {
          status = EmailDeliveryStatus.BOUNCED;
          const rawBounceType = String(
            event.data?.bounce?.type || event.data?.bounce_type || ''
          ).toLowerCase();
          bounceType =
            rawBounceType === 'hard' || rawBounceType === 'permanent'
              ? BounceType.HARD
              : BounceType.SOFT;
          bounceReason = event.data?.bounce?.message || event.data?.bounce_reason;
          break;
        }
        case 'email.complained':
        case 'email.complaint':
          status = EmailDeliveryStatus.COMPLAINED;
          bounceReason = event.data?.reason || 'Spam complaint';
          break;
        case 'email.delivery_delayed':
          // Temporary delay: do not treat as hard bounce
          status = EmailDeliveryStatus.FAILED;
          bounceReason = event.data?.reason || 'Delivery delayed';
          break;
        default:
          logger.warn('Unknown Resend event type', { eventType, messageId });
          return res.status(200).json({ received: true });
      }

      await emailDeliveryTracking.processDeliveryEvent({
        messageId,
        email,
        status,
        provider: 'resend',
        bounceType,
        bounceReason,
        eventId,
        timestamp: event.created_at ? new Date(event.created_at) : new Date(),
        metadata: {
          resend_event: eventType,
        },
      });

      res.status(200).json({ received: true });
    } catch (error) {
      logger.error('Failed to process Resend webhook', { error });
      res.status(500).json({ error: 'Failed to process webhook' });
    }
  }
);

/**
 * Admin endpoint to list email suppression entries
 * GET /webhooks/suppressions
 */
router.get('/suppressions', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const user = req.user as AdminUser | undefined;
    if (!isAdmin(user)) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Only administrators can view the email suppression list',
      });
    }

    const statusParam = req.query.status as string | undefined;
    if (statusParam && !['active', 'tracking', 'overridden'].includes(statusParam)) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Invalid status. Must be "active", "tracking", or "overridden"',
      });
    }

    const limit = parseInt(req.query.limit as string, 10) || 50;
    const offset = parseInt(req.query.offset as string, 10) || 0;

    const entries = await emailDeliveryTracking.listSuppressions({
      status: statusParam as SuppressionStatus | undefined,
      limit,
      offset,
    });

    res.status(200).json({ data: entries, count: entries.length });
  } catch (error) {
    logger.error('Failed to list email suppressions', { error });
    res.status(500).json({ error: 'Failed to list email suppressions' });
  }
});

/**
 * Admin endpoint to inspect a single email suppression entry and its audit trail
 * GET /webhooks/suppressions/:email
 */
router.get('/suppressions/:email', authenticateJWT, async (req: Request, res: Response) => {
  try {
    const user = req.user as AdminUser | undefined;
    if (!isAdmin(user)) {
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Only administrators can inspect email suppression entries',
      });
    }

    const email = req.params.email;
    const [entry, auditHistory] = await Promise.all([
      emailDeliveryTracking.getSuppressionEntry(email),
      emailDeliveryTracking.getSuppressionAuditHistory(email),
    ]);

    if (!entry && auditHistory.length === 0) {
      return res.status(404).json({ error: 'Suppression entry not found' });
    }

    res.status(200).json({ entry, auditHistory });
  } catch (error) {
    logger.error('Failed to inspect email suppression entry', { error });
    res.status(500).json({ error: 'Failed to inspect email suppression entry' });
  }
});

/**
 * Admin endpoint to override an active email suppression while preserving audit history
 * POST /webhooks/suppressions/:email/override
 */
router.post(
  '/suppressions/:email/override',
  authenticateJWT,
  async (req: Request, res: Response) => {
    try {
      const user = req.user as AdminUser | undefined;
      if (!isAdmin(user)) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Only administrators can override email suppressions',
        });
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'A non-empty override reason is required for audit logging',
        });
      }

      const actorId = String(user?.id ?? user?.email ?? 'admin');
      const updated = await emailDeliveryTracking.overrideSuppression(
        req.params.email,
        actorId,
        reason
      );

      if (!updated) {
        return res.status(404).json({ error: 'Suppression entry not found' });
      }

      res.status(200).json({
        success: true,
        entry: updated,
      });
    } catch (error) {
      logger.error('Failed to override email suppression', { error });
      res.status(500).json({ error: 'Failed to override email suppression' });
    }
  }
);

/**
 * Admin endpoint to view email delivery status by message ID / notification ID
 * GET /webhooks/delivery-status/:messageId
 */
router.get('/delivery-status/:messageId', async (req: Request, res: Response) => {
  try {
    const { messageId } = req.params;
    const status = await emailDeliveryTracking.getDeliveryStatusByMessageId(messageId);
    if (!status) {
      return res.status(404).json({ error: 'Notification delivery status not found' });
    }
    res.status(200).json(status);
  } catch (error) {
    logger.error('Failed to get delivery status by message ID', { error });
    res.status(500).json({ error: 'Failed to get delivery status' });
  }
});

/**
 * Admin endpoint to view email delivery statistics
 * GET /webhooks/email-stats
 */
router.get('/email-stats', async (req: Request, res: Response) => {
  try {
    const provider = req.query.provider as 'sendgrid' | 'resend' | undefined;

    const stats = await emailDeliveryTracking.getDeliveryStats(provider);

    res.status(200).json(stats);
  } catch (error) {
    logger.error('Failed to get email stats', { error });
    res.status(500).json({ error: 'Failed to get email stats' });
  }
});

/**
 * Admin endpoint to view email activity for specific email address
 * GET /webhooks/email-activity/:email
 */
router.get('/email-activity/:email', async (req: Request, res: Response) => {
  try {
    const email = req.params.email;
    const limit = parseInt(req.query.limit as string) || 50;

    const activity = await emailDeliveryTracking.getEmailActivity(email, limit);

    res.status(200).json({
      email,
      activity,
      count: activity.length,
    });
  } catch (error) {
    logger.error('Failed to get email activity', { error });
    res.status(500).json({ error: 'Failed to get email activity' });
  }
});

export default router;

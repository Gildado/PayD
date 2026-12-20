import { pool } from '../config/database.js';
import axios from 'axios';
import crypto from 'crypto';

export const WEBHOOK_EVENTS = {
  PAYROLL_COMPLETED:         'payroll.completed',
  PAYROLL_FAILED:            'payroll.failed',
  PAYROLL_STARTED:           'payroll.started',
  EMPLOYEE_ADDED:            'employee.added',
  EMPLOYEE_UPDATED:          'employee.updated',
  EMPLOYEE_REMOVED:          'employee.removed',
  EMPLOYEE_DELETED:          'employee.deleted',
  BALANCE_LOW:               'balance.low',
  TRANSACTION_COMPLETED:     'transaction.completed',
  TRANSACTION_FAILED:        'transaction.failed',
  CONTRACT_UPGRADED:         'contract.upgraded',
  MULTISIG_CREATED:          'multisig.created',
  MULTISIG_EXECUTED:         'multisig.executed',
  PAYMENT_COMPLETED:         'payment.completed',
  PAYMENT_FAILED:            'payment.failed',
  CLAIMABLE_BALANCE_CREATED: 'claimable_balance.created',
  CLAIMABLE_BALANCE_CLAIMED: 'claimable_balance.claimed',
  CLAIMABLE_BALANCE_RECLAIMED: 'claimable_balance.reclaimed',
  CLAIMABLE_BALANCE_EXPIRING: 'claimable_balance.expiring',
  STORAGE_RENT_EXPIRING: 'storage.rent.expiring',
} as const;

const MAX_ATTEMPTS = 4;

function backoffMs(attempt: number): number {
  return 1000 * Math.pow(2, attempt - 1);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateSignature(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export class WebhookService {
  static async dispatch(
    eventType: string,
    organizationId: number,
    payload: object,
  ): Promise<void> {
    const result = await pool.query(
      `WITH expired_secrets AS (
         UPDATE webhook_subscriptions
         SET previous_secret = NULL, previous_secret_expires_at = NULL
         WHERE organization_id = $1 AND previous_secret_expires_at <= NOW()
       )
       SELECT id, url, secret,
              CASE WHEN previous_secret_expires_at > NOW() THEN previous_secret ELSE NULL END AS previous_secret
       FROM webhook_subscriptions
       WHERE organization_id = $1 AND is_active = true
         AND (events @> ARRAY[$2] OR events @> ARRAY['*'])`,
      [organizationId, eventType],
    );

    if (result.rows.length === 0) return;

    const payloadStr = JSON.stringify(payload);

    await Promise.allSettled(
      result.rows.map((sub) => this.deliverWithRetry(sub, eventType, payloadStr, 1)),
    );
  }

  static async rotateSecret(
    subscriptionId: string,
    organizationId: number,
    newSecret: string,
    overlapHours = 24
  ): Promise<boolean> {
    if (newSecret.length < 32 || newSecret.length > 256) {
      throw new Error('Secret must be between 32 and 256 characters.');
    }
    if (!Number.isInteger(overlapHours) || overlapHours < 1 || overlapHours > 720) {
      throw new Error('Overlap window must be between 1 and 720 hours.');
    }

    const result = await pool.query(
      `UPDATE webhook_subscriptions
       SET previous_secret = secret,
           previous_secret_expires_at = NOW() + ($3 * INTERVAL '1 hour'),
           secret = $4,
           updated_at = NOW()
       WHERE id = $1 AND organization_id = $2
       RETURNING id`,
      [subscriptionId, organizationId, overlapHours, newSecret]
    );
    return result.rows.length > 0;
  }

  private static async deliverWithRetry(
    subscription: {
      id: string | number;
      url: string;
      secret: string;
      previous_secret?: string | null;
    },
    eventType: string,
    payloadStr: string,
    attempt: number,
  ): Promise<void> {
    try {
      const signature = generateSignature(payloadStr, subscription.secret);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-PayD-Signature': `sha256=${signature}`,
        'X-PayD-Event': eventType,
        'X-PayD-Delivery-Attempt': String(attempt),
      };
      if (subscription.previous_secret) {
        headers['X-PayD-Signature-Previous'] =
          `sha256=${generateSignature(payloadStr, subscription.previous_secret)}`;
      }

      await axios.post(subscription.url, payloadStr, {
        headers,
        timeout: 10000,
      });

      await pool.query(
        `INSERT INTO webhook_delivery_logs
           (subscription_id, event_type, payload, response_status, response_body, error_message, attempt_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [subscription.id, eventType, payloadStr, 200, null, null, attempt],
      );
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);

      await pool.query(
        `INSERT INTO webhook_delivery_logs
           (subscription_id, event_type, payload, response_status, response_body, error_message, attempt_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [subscription.id, eventType, payloadStr, null, null, errorMessage, attempt],
      );

      if (attempt < MAX_ATTEMPTS) {
        await wait(backoffMs(attempt));
        await this.deliverWithRetry(subscription, eventType, payloadStr, attempt + 1);
      }
    }
  }
}

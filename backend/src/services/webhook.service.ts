import { pool } from '../config/database.js';
import axios from 'axios';
import crypto from 'crypto';

export const WEBHOOK_EVENTS = {
  PAYROLL_COMPLETED:           'payroll.completed',
  PAYROLL_FAILED:              'payroll.failed',
  PAYROLL_STARTED:             'payroll.started',
  EMPLOYEE_ADDED:              'employee.added',
  EMPLOYEE_UPDATED:            'employee.updated',
  EMPLOYEE_REMOVED:            'employee.removed',
  EMPLOYEE_DELETED:            'employee.deleted',
  BALANCE_LOW:                 'balance.low',
  TRANSACTION_COMPLETED:       'transaction.completed',
  TRANSACTION_FAILED:          'transaction.failed',
  CONTRACT_UPGRADED:           'contract.upgraded',
  MULTISIG_CREATED:            'multisig.created',
  MULTISIG_EXECUTED:           'multisig.executed',
  PAYMENT_COMPLETED:           'payment.completed',
  PAYMENT_FAILED:              'payment.failed',
  CLAIMABLE_BALANCE_CREATED:   'claimable_balance.created',
  CLAIMABLE_BALANCE_CLAIMED:   'claimable_balance.claimed',
  CLAIMABLE_BALANCE_RECLAIMED: 'claimable_balance.reclaimed',
  CLAIMABLE_BALANCE_EXPIRING:  'claimable_balance.expiring',
} as const;

const MAX_ATTEMPTS = 4;
const MIN_SECRET_LENGTH = 32;

export const DEFAULT_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_SECRET_OVERLAP_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface WebhookSubscriptionRecord {
  id: string | number;
  organization_id?: number;
  url: string;
  secret: string;
  previous_secret?: string | null;
  previous_secret_expires_at?: string | Date | null;
  events?: string[];
  is_active?: boolean;
}

export interface RotateSecretOptions {
  /** Optional replacement secret (min 32 chars). Auto-generated if omitted. */
  newSecret?: string;
  /** Overlap grace window in milliseconds (0 for immediate cutover; default 24h; max 7d). */
  overlapMs?: number;
  /** Clock override for deterministic testing. */
  now?: Date;
}

export interface RotateSecretResult {
  subscriptionId: string | number;
  organizationId: number;
  secret: string;
  previousSecretExpiresAt: Date | null;
  overlapMs: number;
}

function backoffMs(attempt: number): number {
  return 1000 * Math.pow(2, attempt - 1);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function generateSignature(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(32).toString('hex')}`;
}

/**
 * Determine whether a subscription's previous secret is still inside its active overlap window.
 */
export function hasActivePreviousSecret(
  subscription: Pick<WebhookSubscriptionRecord, 'previous_secret' | 'previous_secret_expires_at'>,
  now: Date = new Date()
): boolean {
  if (!subscription.previous_secret || !subscription.previous_secret_expires_at) {
    return false;
  }
  const expiresAt =
    subscription.previous_secret_expires_at instanceof Date
      ? subscription.previous_secret_expires_at
      : new Date(subscription.previous_secret_expires_at);

  return Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() > now.getTime();
}

/**
 * Build signature headers for a webhook delivery.
 * - Always emits `X-PayD-Signature: sha256=<primary>` signed with the current secret.
 * - During an active rotation overlap window, also emits:
 *   - `X-PayD-Signature-Previous: sha256=<previous>`
 *   - `X-PayD-Signatures: sha256=<primary>,sha256=<previous>`
 * - Once `previous_secret_expires_at <= now`, the previous secret automatically expires
 *   and is no longer included in outgoing headers.
 */
export function buildSignatureHeaders(
  payloadStr: string,
  subscription: Pick<WebhookSubscriptionRecord, 'secret' | 'previous_secret' | 'previous_secret_expires_at'>,
  now: Date = new Date()
): Record<string, string> {
  const primarySig = `sha256=${generateSignature(payloadStr, subscription.secret)}`;
  const headers: Record<string, string> = {
    'X-PayD-Signature': primarySig,
  };

  if (hasActivePreviousSecret(subscription, now) && subscription.previous_secret) {
    const previousSig = `sha256=${generateSignature(payloadStr, subscription.previous_secret)}`;
    headers['X-PayD-Signature-Previous'] = previousSig;
    headers['X-PayD-Signatures'] = `${primarySig},${previousSig}`;
  }

  return headers;
}

function timingSafeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readHeaderValues(
  headers: Record<string, string | string[] | undefined>,
  headerName: string
): string[] {
  const target = headerName.toLowerCase();
  const values: string[] = [];
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target || v === undefined) continue;
    const rawList = Array.isArray(v) ? v : [v];
    for (const raw of rawList) {
      for (const part of raw.split(',')) {
        const trimmed = part.trim();
        if (trimmed) values.push(trimmed);
      }
    }
  }
  return values;
}

/**
 * Consumer-side constant-time verification helper supporting single-secret and
 * dual-secret rotation headers (`X-PayD-Signature`, `X-PayD-Signature-Previous`,
 * and `X-PayD-Signatures`).
 */
export function verifyWebhookSignature(
  payloadStr: string,
  headers: Record<string, string | string[] | undefined>,
  secret: string
): boolean {
  if (!secret) return false;
  const expected = `sha256=${generateSignature(payloadStr, secret)}`;

  const candidates = [
    ...readHeaderValues(headers, 'X-PayD-Signatures'),
    ...readHeaderValues(headers, 'X-PayD-Signature'),
    ...readHeaderValues(headers, 'X-PayD-Signature-Previous'),
  ];

  return candidates.some((candidate) => timingSafeHexEquals(candidate, expected));
}

export class WebhookService {
  static async dispatch(
    eventType: string,
    organizationId: number,
    payload: object,
    now: Date = new Date()
  ): Promise<void> {
    const result = await pool.query(
      `SELECT * FROM webhook_subscriptions
       WHERE organization_id = $1 AND is_active = true
         AND (events @> ARRAY[$2] OR events @> ARRAY['*'])`,
      [organizationId, eventType]
    );

    if (result.rows.length === 0) return;

    const payloadStr = JSON.stringify(payload);

    await Promise.allSettled(
      result.rows.map((sub) => this.deliverWithRetry(sub, eventType, payloadStr, 1, now))
    );
  }

  /**
   * Rotate the signing secret for a specific subscription with a configurable
   * overlap window so consumers can migrate without downtime.
   */
  static async rotateSecret(
    subscriptionId: string | number,
    organizationId: number,
    options: RotateSecretOptions = {}
  ): Promise<RotateSecretResult> {
    const overlapMs = options.overlapMs ?? DEFAULT_SECRET_OVERLAP_MS;
    if (!Number.isFinite(overlapMs) || overlapMs < 0 || overlapMs > MAX_SECRET_OVERLAP_MS) {
      throw new Error(
        `overlapMs must be between 0 and ${MAX_SECRET_OVERLAP_MS} ms (7 days)`
      );
    }

    const newSecret = options.newSecret ?? generateWebhookSecret();
    if (typeof newSecret !== 'string' || newSecret.trim().length < MIN_SECRET_LENGTH) {
      throw new Error(`New webhook secret must be at least ${MIN_SECRET_LENGTH} characters long`);
    }

    const now = options.now ?? new Date();
    const existingResult = await pool.query(
      `SELECT id, organization_id, secret
       FROM webhook_subscriptions
       WHERE id = $1 AND organization_id = $2`,
      [subscriptionId, organizationId]
    );

    if (existingResult.rows.length === 0) {
      throw new Error(`Webhook subscription "${subscriptionId}" not found for organization ${organizationId}`);
    }

    const currentSecret: string = existingResult.rows[0].secret;
    if (currentSecret === newSecret) {
      throw new Error('New webhook secret must be different from the current secret');
    }

    const previousSecret = overlapMs > 0 ? currentSecret : null;
    const previousSecretExpiresAt = overlapMs > 0 ? new Date(now.getTime() + overlapMs) : null;

    await pool.query(
      `UPDATE webhook_subscriptions
       SET secret = $1,
           previous_secret = $2,
           previous_secret_expires_at = $3,
           updated_at = NOW()
       WHERE id = $4 AND organization_id = $5`,
      [newSecret, previousSecret, previousSecretExpiresAt, subscriptionId, organizationId]
    );

    return {
      subscriptionId,
      organizationId,
      secret: newSecret,
      previousSecretExpiresAt,
      overlapMs,
    };
  }

  /**
   * Clear expired previous secrets from the database.
   * Note: delivery signing already ignores expired secrets automatically.
   */
  static async purgeExpiredPreviousSecrets(now: Date = new Date()): Promise<number> {
    const result = await pool.query(
      `UPDATE webhook_subscriptions
       SET previous_secret = NULL,
           previous_secret_expires_at = NULL,
           updated_at = NOW()
       WHERE previous_secret IS NOT NULL
         AND previous_secret_expires_at IS NOT NULL
         AND previous_secret_expires_at <= $1`,
      [now]
    );
    return result.rowCount ?? 0;
  }

  private static async deliverWithRetry(
    subscription: WebhookSubscriptionRecord,
    eventType: string,
    payloadStr: string,
    attempt: number,
    now: Date = new Date()
  ): Promise<void> {
    try {
      const signatureHeaders = buildSignatureHeaders(payloadStr, subscription, now);

      await axios.post(subscription.url, payloadStr, {
        headers: {
          'Content-Type': 'application/json',
          ...signatureHeaders,
          'X-PayD-Event': eventType,
          'X-PayD-Delivery-Attempt': String(attempt),
        },
        timeout: 10000,
      });

      await pool.query(
        `INSERT INTO webhook_delivery_logs
           (subscription_id, event_type, payload, response_status, response_body, error_message, attempt_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [subscription.id, eventType, payloadStr, 200, null, null, attempt]
      );
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);

      await pool.query(
        `INSERT INTO webhook_delivery_logs
           (subscription_id, event_type, payload, response_status, response_body, error_message, attempt_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [subscription.id, eventType, payloadStr, null, null, errorMessage, attempt]
      );

      if (attempt < MAX_ATTEMPTS) {
        await wait(backoffMs(attempt));
        await this.deliverWithRetry(subscription, eventType, payloadStr, attempt + 1, now);
      }
    }
  }
}

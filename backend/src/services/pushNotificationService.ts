import { query } from '../config/database.js';
import logger from '../utils/logger.js';
import { pushInvalidTokensRemoved } from '../utils/metrics.js';

export type PushPlatform = 'ios' | 'android' | 'web';

export interface PushResult {
  success: boolean;
  messageId?: string;
  error?: string;
  deliveredCount?: number;
  failedCount?: number;
  removedTokensCount?: number;
}

export interface PushToken {
  employeeId: number;
  token: string;
  platform: PushPlatform;
  createdAt: Date;
}

export interface PushPayload {
  title: string;
  body: string;
  data: Record<string, string>;
}

export interface PushTokenDeliveryResult {
  success: boolean;
  messageId?: string;
  /** Structured provider error code (e.g. FCM UNREGISTERED, APNs BadDeviceToken). */
  errorCode?: string;
  /** HTTP status code returned by the push provider, if available. */
  httpStatus?: number;
  error?: string;
}

export interface IPushProvider {
  sendToToken(token: PushToken, payload: PushPayload): Promise<PushTokenDeliveryResult>;
}

/**
 * Structured error codes returned by FCM, APNs, and Web Push indicating that a
 * device token is permanently invalid and will never succeed on retry.
 */
const PERMANENT_UNREGISTERED_CODES = new Set<string>([
  // FCM HTTP v1 / Admin SDK / Legacy
  'UNREGISTERED',
  'MESSAGING/REGISTRATION-TOKEN-NOT-REGISTERED',
  'NOTREGISTERED',
  // APNs
  'UNREGISTERED_DEVICE',
  // Web Push
  'PUSHSUBSCRIPTIONEXPIRED',
  'SUBSCRIPTION_EXPIRED',
]);

const PERMANENT_INVALID_TOKEN_CODES = new Set<string>([
  // FCM Admin SDK / Legacy
  'MESSAGING/INVALID-REGISTRATION-TOKEN',
  'INVALIDREGISTRATION',
  // APNs
  'BADDEVICETTOKEN',
  'BADDEVICETOKEN',
  'DEVICETOKENNOTFORTOPIC',
]);

/**
 * Bounded metric reason values for `push_invalid_tokens_removed_total`.
 */
export type InvalidTokenMetricReason = 'unregistered' | 'invalid_token' | 'gone';

/**
 * Classifies whether a push provider delivery failure represents a permanent
 * invalid/unregistered device token that should be removed from storage.
 *
 * Returns the bounded metric reason when the token should be removed, or `null`
 * for transient, retryable, authentication, rate-limit, or unknown errors.
 */
export function classifyPermanentInvalidTokenError(result: {
  errorCode?: string;
  httpStatus?: number;
}): InvalidTokenMetricReason | null {
  const normalizedCode = result.errorCode?.trim().toUpperCase();

  if (normalizedCode) {
    if (PERMANENT_UNREGISTERED_CODES.has(normalizedCode)) {
      return 'unregistered';
    }
    if (PERMANENT_INVALID_TOKEN_CODES.has(normalizedCode)) {
      return 'invalid_token';
    }
    // Explicit APNs "Unregistered" (normalized above to UNREGISTERED) is already matched.
    // Explicitly ignore transient/retryable or auth/config errors even if paired with unusual status codes.
    return null;
  }

  // Web Push (RFC 8030) and APNs return HTTP 410 Gone for expired/unregistered subscriptions.
  if (result.httpStatus === 410) {
    return 'gone';
  }

  return null;
}

export function isPermanentInvalidTokenError(result: {
  errorCode?: string;
  httpStatus?: number;
}): boolean {
  return classifyPermanentInvalidTokenError(result) !== null;
}

/**
 * Default stub push provider used when no external FCM/APNs/Web Push provider
 * credentials are configured.
 */
export class StubPushProvider implements IPushProvider {
  async sendToToken(token: PushToken, payload: PushPayload): Promise<PushTokenDeliveryResult> {
    logger.info('Push notification stub - would send to device', {
      employeeId: token.employeeId,
      platform: token.platform,
      title: payload.title,
    });

    return {
      success: true,
      messageId: `stub-${Date.now()}`,
    };
  }
}

export class PushNotificationService {
  private readonly provider: IPushProvider;

  constructor(provider?: IPushProvider) {
    this.provider = provider ?? new StubPushProvider();
  }

  async send(
    employeeId: number,
    title: string,
    body: string,
    data: Record<string, string>
  ): Promise<PushResult> {
    try {
      const tokens = await this.getTokensForEmployee(employeeId);

      if (tokens.length === 0) {
        logger.info('No push tokens found for employee', { employeeId });
        return {
          success: true,
          messageId: 'no-tokens',
          deliveredCount: 0,
          failedCount: 0,
          removedTokensCount: 0,
        };
      }

      const payload: PushPayload = { title, body, data };
      let firstMessageId: string | undefined;
      let deliveredCount = 0;
      let failedCount = 0;
      let removedTokensCount = 0;
      const errors: string[] = [];

      for (const tokenRecord of tokens) {
        let deliveryResult: PushTokenDeliveryResult;
        try {
          deliveryResult = await this.provider.sendToToken(tokenRecord, payload);
        } catch (providerError) {
          // Network/transport exceptions are treated as transient delivery failures.
          const errMsg =
            providerError instanceof Error ? providerError.message : 'Unknown provider error';
          deliveryResult = {
            success: false,
            error: errMsg,
          };
        }

        if (deliveryResult.success) {
          deliveredCount += 1;
          if (!firstMessageId && deliveryResult.messageId) {
            firstMessageId = deliveryResult.messageId;
          }
          continue;
        }

        failedCount += 1;
        const failureMessage =
          deliveryResult.error || deliveryResult.errorCode || 'Push delivery failed';
        errors.push(failureMessage);

        const invalidReason = classifyPermanentInvalidTokenError(deliveryResult);
        if (invalidReason) {
          const removed = await this.safeRemoveInvalidToken(
            employeeId,
            tokenRecord,
            invalidReason,
            deliveryResult.errorCode
          );
          if (removed) {
            removedTokensCount += 1;
          }
        } else {
          logger.warn('Transient push delivery failure; retaining device token', {
            employeeId,
            platform: tokenRecord.platform,
            errorCode: deliveryResult.errorCode,
            httpStatus: deliveryResult.httpStatus,
          });
        }
      }

      if (deliveredCount > 0) {
        return {
          success: true,
          messageId: firstMessageId ?? `push-${Date.now()}`,
          deliveredCount,
          failedCount,
          removedTokensCount,
        };
      }

      return {
        success: false,
        error: errors[0] || 'Push notification delivery failed for all registered tokens',
        deliveredCount,
        failedCount,
        removedTokensCount,
      };
    } catch (error) {
      logger.error('Push notification error', {
        employeeId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  async registerToken(
    employeeId: number,
    token: string,
    platform: PushPlatform
  ): Promise<void> {
    try {
      await query(
        `INSERT INTO push_tokens (employee_id, token, platform)
        VALUES ($1, $2, $3)
        ON CONFLICT (employee_id, token) 
        DO UPDATE SET platform = $3, updated_at = NOW()`,
        [employeeId, token, platform]
      );

      logger.info('Push token registered', {
        employeeId,
        platform,
      });
    } catch (error) {
      logger.error('Error registering push token', {
        employeeId,
        platform,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  }

  async removeToken(employeeId: number, token: string): Promise<boolean> {
    try {
      const result = await query(
        'DELETE FROM push_tokens WHERE employee_id = $1 AND token = $2',
        [employeeId, token]
      );

      const deleted = (result.rowCount ?? 0) > 0;
      logger.info('Push token removed', {
        employeeId,
        deleted,
      });
      return deleted;
    } catch (error) {
      logger.error('Error removing push token', {
        employeeId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  }

  /**
   * Safely and idempotently removes a single permanently invalid push token
   * without affecting any other tokens belonging to the same employee and
   * without allowing cleanup failures to obscure the original delivery failure.
   */
  private async safeRemoveInvalidToken(
    employeeId: number,
    tokenRecord: PushToken,
    reason: InvalidTokenMetricReason,
    providerErrorCode?: string
  ): Promise<boolean> {
    try {
      const deleted = await this.removeToken(employeeId, tokenRecord.token);
      if (deleted) {
        pushInvalidTokensRemoved.inc({
          platform: tokenRecord.platform,
          reason,
        });
      }

      logger.info('Processed permanent invalid push token response', {
        employeeId,
        platform: tokenRecord.platform,
        reason,
        providerErrorCode,
        removed: deleted,
      });
      return deleted;
    } catch (cleanupError) {
      logger.error('Failed to remove invalid push token after permanent provider error', {
        employeeId,
        platform: tokenRecord.platform,
        reason,
        providerErrorCode,
        error: cleanupError instanceof Error ? cleanupError.message : 'Unknown error',
      });
      return false;
    }
  }

  private async getTokensForEmployee(employeeId: number): Promise<PushToken[]> {
    try {
      const result = await query(
        `SELECT employee_id, token, platform, created_at
        FROM push_tokens
        WHERE employee_id = $1`,
        [employeeId]
      );

      return result.rows.map((row) => ({
        employeeId: row.employee_id,
        token: row.token,
        platform: row.platform,
        createdAt: row.created_at,
      }));
    } catch (error) {
      logger.error('Error fetching push tokens', {
        employeeId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }
  }
}

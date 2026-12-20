import axios from 'axios';
import crypto from 'crypto';
import { pool } from '../../config/database.js';
import {
  DEFAULT_SECRET_OVERLAP_MS,
  MAX_SECRET_OVERLAP_MS,
  WEBHOOK_EVENTS,
  WebhookService,
  buildSignatureHeaders,
  verifyWebhookSignature,
} from '../webhook.service.js';

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
}));

jest.mock('../../config/database.js', () => ({
  __esModule: true,
  pool: {
    query: jest.fn(),
  },
}));

const makeSecret = () => `whsec_${crypto.randomBytes(32).toString('hex')}`;

describe('WebhookService per-subscription secret rotation with overlap (#1999)', () => {
  const mockedAxiosPost = axios.post as jest.Mock;
  const mockedQuery = pool.query as jest.Mock;

  beforeEach(() => {
    mockedAxiosPost.mockReset();
    mockedQuery.mockReset();
  });

  it('signs with both new and previous secrets during the overlap window so consumers can verify with either', async () => {
    const oldSecret = makeSecret();
    const newSecret = makeSecret();
    const now = new Date('2026-12-20T12:00:00.000Z');
    const expiresAt = new Date(now.getTime() + 60 * 60 * 1000); // +1 hour

    const rotatingSub = {
      id: 'sub_rot_1',
      organization_id: 42,
      url: 'https://consumer.example.com/hooks',
      secret: newSecret,
      previous_secret: oldSecret,
      previous_secret_expires_at: expiresAt,
      events: ['*'],
      is_active: true,
    };

    mockedQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT * FROM webhook_subscriptions')) {
        return { rows: [rotatingSub] };
      }
      return { rows: [], rowCount: 1 };
    });
    mockedAxiosPost.mockResolvedValue({ status: 200 });

    const payload = { paymentId: 'pay_overlap_1', amount: '150.00' };
    await WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_COMPLETED, 42, payload, now);

    expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
    const [, sentPayload, axiosConfig] = mockedAxiosPost.mock.calls[0];
    const headers = axiosConfig.headers as Record<string, string>;

    expect(headers['X-PayD-Signature']).toMatch(/^sha256=/);
    expect(headers['X-PayD-Signature-Previous']).toMatch(/^sha256=/);
    expect(headers['X-PayD-Signatures']).toBe(
      `${headers['X-PayD-Signature']},${headers['X-PayD-Signature-Previous']}`
    );

    // Consumer verifies cleanly with EITHER secret during overlap
    expect(verifyWebhookSignature(sentPayload, headers, newSecret)).toBe(true);
    expect(verifyWebhookSignature(sentPayload, headers, oldSecret)).toBe(true);
    expect(verifyWebhookSignature(sentPayload, headers, makeSecret())).toBe(false);
  });

  it('automatically expires the old secret once previous_secret_expires_at elapses', async () => {
    const oldSecret = makeSecret();
    const newSecret = makeSecret();
    const expiresAt = new Date('2026-12-20T13:00:00.000Z');
    const afterExpiry = new Date('2026-12-20T13:00:00.000Z');

    const payloadStr = JSON.stringify({ event: 'payroll.completed', runId: 99 });
    const headersBefore = buildSignatureHeaders(
      payloadStr,
      {
        secret: newSecret,
        previous_secret: oldSecret,
        previous_secret_expires_at: expiresAt,
      },
      new Date(expiresAt.getTime() - 1)
    );
    expect(verifyWebhookSignature(payloadStr, headersBefore, oldSecret)).toBe(true);
    expect(verifyWebhookSignature(payloadStr, headersBefore, newSecret)).toBe(true);

    // At/after expiry: previous secret stops being emitted and fails verification automatically
    const headersAfter = buildSignatureHeaders(
      payloadStr,
      {
        secret: newSecret,
        previous_secret: oldSecret,
        previous_secret_expires_at: expiresAt,
      },
      afterExpiry
    );
    expect(headersAfter['X-PayD-Signature']).toMatch(/^sha256=/);
    expect(headersAfter['X-PayD-Signature-Previous']).toBeUndefined();
    expect(headersAfter['X-PayD-Signatures']).toBeUndefined();

    expect(verifyWebhookSignature(payloadStr, headersAfter, newSecret)).toBe(true);
    expect(verifyWebhookSignature(payloadStr, headersAfter, oldSecret)).toBe(false);
  });

  it('rotates a subscription secret in the database and schedules automatic previous-secret expiration', async () => {
    const currentSecret = makeSecret();
    const now = new Date('2026-12-20T12:00:00.000Z');
    const overlapMs = 2 * 60 * 60 * 1000; // 2 hours

    mockedQuery
      .mockResolvedValueOnce({
        rows: [{ id: 'sub_abc', organization_id: 9, secret: currentSecret }],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const result = await WebhookService.rotateSecret('sub_abc', 9, { overlapMs, now });

    expect(result.subscriptionId).toBe('sub_abc');
    expect(result.organizationId).toBe(9);
    expect(result.secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(result.secret).not.toBe(currentSecret);
    expect(result.previousSecretExpiresAt).toEqual(new Date(now.getTime() + overlapMs));

    expect(mockedQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('UPDATE webhook_subscriptions'),
      [result.secret, currentSecret, new Date(now.getTime() + overlapMs), 'sub_abc', 9]
    );
  });

  it('supports immediate cutover (overlapMs = 0) and validates secret/overlap bounds', async () => {
    const currentSecret = makeSecret();
    const nextSecret = makeSecret();
    const now = new Date('2026-12-20T12:00:00.000Z');

    mockedQuery
      .mockResolvedValueOnce({
        rows: [{ id: 'sub_cut', organization_id: 3, secret: currentSecret }],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const cutover = await WebhookService.rotateSecret('sub_cut', 3, {
      newSecret: nextSecret,
      overlapMs: 0,
      now,
    });
    expect(cutover.previousSecretExpiresAt).toBeNull();
    expect(mockedQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('UPDATE webhook_subscriptions'),
      [nextSecret, null, null, 'sub_cut', 3]
    );

    // Reject invalid overlap windows and weak/duplicate secrets
    await expect(
      WebhookService.rotateSecret('sub_cut', 3, { overlapMs: MAX_SECRET_OVERLAP_MS + 1 })
    ).rejects.toThrow(/overlapMs/);

    await expect(
      WebhookService.rotateSecret('sub_cut', 3, { newSecret: 'too-short' })
    ).rejects.toThrow(/at least 32/);

    mockedQuery.mockResolvedValueOnce({
      rows: [{ id: 'sub_cut', organization_id: 3, secret: currentSecret }],
    });
    await expect(
      WebhookService.rotateSecret('sub_cut', 3, {
        newSecret: currentSecret,
        overlapMs: DEFAULT_SECRET_OVERLAP_MS,
      })
    ).rejects.toThrow(/different from the current secret/);
  });

  it('purges expired previous secrets from the database', async () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    mockedQuery.mockResolvedValueOnce({ rowCount: 4 });

    const purged = await WebhookService.purgeExpiredPreviousSecrets(now);
    expect(purged).toBe(4);
    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining('previous_secret = NULL'),
      [now]
    );
  });
});

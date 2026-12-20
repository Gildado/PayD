import crypto from 'crypto';
import { jest } from '@jest/globals';

const mockedAxiosPost = jest.fn();
const mockedQuery = jest.fn();

jest.unstable_mockModule('axios', () => ({
  default: { post: mockedAxiosPost },
}));
jest.unstable_mockModule('../../config/database.js', () => ({
  pool: { query: mockedQuery },
}));

const { WEBHOOK_EVENTS, WebhookService } = await import('../webhook.service.js');

describe('WebhookService', () => {
  const subscription = {
    id: 'sub_123',
    organization_id: 77,
    url: 'https://example.com/webhooks/payd',
    secret: 'super-secret-webhook-key',
    events: ['*'],
    is_active: true,
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedAxiosPost.mockReset();
    mockedQuery.mockReset();
    mockedQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM webhook_subscriptions')) {
        return { rows: [subscription] };
      }

      return { rows: [], rowCount: 1 };
    });
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retries failed deliveries with exponential backoff until one succeeds', async () => {
    const timeoutSpy = jest.spyOn(global, 'setTimeout');
    mockedAxiosPost
      .mockRejectedValueOnce(new Error('temporary outage'))
      .mockRejectedValueOnce(new Error('receiver still unavailable'))
      .mockResolvedValueOnce({ status: 200, data: { delivered: true } });

    const dispatchPromise = WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_COMPLETED, 77, {
      paymentId: 'pay_123',
    });

    await jest.runAllTimersAsync();
    await dispatchPromise;

    expect(mockedAxiosPost).toHaveBeenCalledTimes(3);
    expect(timeoutSpy.mock.calls.map(([, delay]) => delay)).toEqual([1000, 2000]);
    expect(mockedQuery).toHaveBeenCalledTimes(4);
    expect(mockedQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('INSERT INTO webhook_delivery_logs'),
      expect.arrayContaining(['sub_123', WEBHOOK_EVENTS.PAYMENT_COMPLETED, expect.any(String), 1])
    );
    expect(mockedQuery).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining('INSERT INTO webhook_delivery_logs'),
      expect.arrayContaining(['sub_123', WEBHOOK_EVENTS.PAYMENT_COMPLETED, expect.any(String), 2])
    );
    expect(mockedQuery).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('INSERT INTO webhook_delivery_logs'),
      expect.arrayContaining(['sub_123', WEBHOOK_EVENTS.PAYMENT_COMPLETED, expect.any(String), 3])
    );
  });

  it('stops after the maximum number of attempts and logs each failed delivery', async () => {
    const timeoutSpy = jest.spyOn(global, 'setTimeout');
    mockedAxiosPost.mockRejectedValue(new Error('endpoint offline'));

    const dispatchPromise = WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_FAILED, 77, {
      paymentId: 'pay_456',
    });

    await jest.runAllTimersAsync();
    await dispatchPromise;

    expect(mockedAxiosPost).toHaveBeenCalledTimes(4);
    expect(timeoutSpy.mock.calls.map(([, delay]) => delay)).toEqual([1000, 2000, 4000]);
    expect(mockedQuery).toHaveBeenCalledTimes(5);
    expect(mockedQuery).toHaveBeenLastCalledWith(
      expect.stringContaining('INSERT INTO webhook_delivery_logs'),
      expect.arrayContaining(['sub_123', WEBHOOK_EVENTS.PAYMENT_FAILED, expect.any(String), null, null, 'endpoint offline', 4])
    );
  });

  it('includes HMAC-SHA256 signature header in webhook delivery', async () => {
    mockedAxiosPost.mockResolvedValue({ status: 200, data: { received: true } });

    await WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_COMPLETED, 77, {
      paymentId: 'pay_789',
    });

    expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
    const callArgs = mockedAxiosPost.mock.calls[0];
    expect(callArgs[0]).toBe(subscription.url);
    expect(callArgs[2].headers).toMatchObject({
      'Content-Type': 'application/json',
      'X-PayD-Signature': expect.stringMatching(/^sha256=/),
      'X-PayD-Event': WEBHOOK_EVENTS.PAYMENT_COMPLETED,
      'X-PayD-Delivery-Attempt': '1',
    });
  });

  it('includes correct signature for webhook payload', async () => {
    mockedAxiosPost.mockResolvedValue({ status: 200 });

    const payload = { paymentId: 'pay_999' };
    await WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_COMPLETED, 77, payload);

    const payloadStr = JSON.stringify(payload);
    const expectedSignature = `sha256=${crypto
      .createHmac('sha256', subscription.secret)
      .update(payloadStr)
      .digest('hex')}`;

    expect(mockedAxiosPost).toHaveBeenCalledWith(
      subscription.url,
      payloadStr,
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-PayD-Signature': expectedSignature,
        }),
      })
    );
  });

  it('signs with both active secrets during the overlap window', async () => {
    mockedAxiosPost.mockResolvedValue({ status: 200 });
    const previousSecret = 'old-webhook-secret';
    const newSecret = 'new-webhook-secret';
    mockedQuery.mockResolvedValueOnce({
      rows: [{ ...subscription, secret: newSecret, previous_secret: previousSecret }],
    });

    await WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_COMPLETED, 77, { paymentId: 'pay_012' });

    const [url, payload, options] = mockedAxiosPost.mock.calls[0];
    expect(options.headers['X-PayD-Signature']).toBe(
      `sha256=${crypto.createHmac('sha256', newSecret).update(payload).digest('hex')}`
    );
    expect(options.headers['X-PayD-Signature-Previous']).toBe(
      `sha256=${crypto.createHmac('sha256', previousSecret).update(payload).digest('hex')}`
    );
    expect(url).toBe(subscription.url);
  });

  it('omits the previous signature once the overlap has expired', async () => {
    mockedAxiosPost.mockResolvedValue({ status: 200 });
    mockedQuery.mockResolvedValueOnce({
      rows: [{ ...subscription, previous_secret: null }],
    });

    await WebhookService.dispatch(WEBHOOK_EVENTS.PAYMENT_COMPLETED, 77, { paymentId: 'pay_013' });

    const [, , options] = mockedAxiosPost.mock.calls[0];
    expect(options.headers).not.toHaveProperty('X-PayD-Signature-Previous');
  });

  it('expires the old secret at the configured overlap and scopes rotation to the organization', async () => {
    mockedQuery.mockResolvedValueOnce({ rows: [{ id: subscription.id }] });

    await expect(
      WebhookService.rotateSecret('sub_123', 77, 'n'.repeat(32), 48)
    ).resolves.toBe(true);

    expect(mockedQuery).toHaveBeenCalledWith(
      expect.stringContaining("NOW() + ($3 * INTERVAL '1 hour')"),
      ['sub_123', 77, 48, 'n'.repeat(32)]
    );
    expect(mockedQuery.mock.calls[0]?.[0]).toContain('WHERE id = $1 AND organization_id = $2');
  });
});

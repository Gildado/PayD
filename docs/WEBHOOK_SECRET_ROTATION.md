# Webhook Signing Secret Rotation

PayD supports zero-downtime, per-subscription webhook signing secret rotation with a configurable overlap window (`backend/src/services/webhook.service.ts`).

## How Overlap Signing Works

When a subscription's secret is rotated via `WebhookService.rotateSecret(subscriptionId, organizationId, { overlapMs })`:

1. The newly generated (or supplied) secret becomes the active `secret`.
2. The previous secret is moved to `previous_secret` with `previous_secret_expires_at = now + overlapMs` (default: **24 hours**, maximum: **7 days**).
3. During the overlap window (`now < previous_secret_expires_at`), every outgoing webhook request includes signatures for **both** secrets:
   - `X-PayD-Signature: sha256=<hmac_with_new_secret>`
   - `X-PayD-Signature-Previous: sha256=<hmac_with_old_secret>`
   - `X-PayD-Signatures: sha256=<hmac_with_new_secret>,sha256=<hmac_with_old_secret>`
4. As soon as `now >= previous_secret_expires_at`, the old secret **expires automatically**: PayD stops emitting `X-PayD-Signature-Previous` and `X-PayD-Signatures`, and signs exclusively with the new secret in `X-PayD-Signature`. Calling `WebhookService.purgeExpiredPreviousSecrets()` additionally scrubs expired values from `webhook_subscriptions`.

For emergency key compromise, pass `overlapMs: 0` to cut over immediately with no overlap period.

## Consumer Verification Examples

### Node.js / TypeScript

Check every signature present in `X-PayD-Signatures` (or `X-PayD-Signature` and `X-PayD-Signature-Previous`) using constant-time comparison:

```ts
import crypto from 'crypto';

export function verifyPayDWebhook(
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
  secret: string
): boolean {
  const expected = `sha256=${crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex')}`;

  const collect = (name: string): string[] => {
    const val = headers[name] ?? headers[name.toLowerCase()];
    if (!val) return [];
    const list = Array.isArray(val) ? val : [val];
    return list.flatMap((v) => v.split(',').map((s) => s.trim()).filter(Boolean));
  };

  const candidates = [
    ...collect('X-PayD-Signatures'),
    ...collect('X-PayD-Signature'),
    ...collect('X-PayD-Signature-Previous'),
  ];

  const expectedBuf = Buffer.from(expected, 'utf8');
  return candidates.some((sig) => {
    const sigBuf = Buffer.from(sig, 'utf8');
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);
  });
}
```

### Python

```python
import hmac
import hashlib

def verify_payd_webhook(raw_body: bytes, headers: dict[str, str], secret: str) -> bool:
    expected = "sha256=" + hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    lowered = {k.lower(): v for k, v in headers.items()}

    candidates = []
    for key in ("x-payd-signatures", "x-payd-signature", "x-payd-signature-previous"):
        val = lowered.get(key)
        if val:
            candidates.extend(part.strip() for part in val.split(",") if part.strip())

    return any(hmac.compare_digest(sig, expected) for sig in candidates)
```

## Recommended Rotation Runbook

1. Call `WebhookService.rotateSecret(subscriptionId, organizationId, { overlapMs: 24 * 60 * 60 * 1000 })` and securely record the returned `secret`.
2. Update your webhook consumer configuration to use the new secret before `previousSecretExpiresAt`.
3. During the overlap window, consumers still configured with the old secret continue verifying via `X-PayD-Signature-Previous` / `X-PayD-Signatures`, while upgraded consumers verify via `X-PayD-Signature`.
4. After `previousSecretExpiresAt`, the old secret automatically stops being accepted/emitted.

# Webhook Secret Rotation

Rotate an organization's subscription secret with:

```http
POST /api/v1/webhooks/subscriptions/{id}/rotate-secret
Content-Type: application/json

{"newSecret":"<new 32-256 character secret>","overlapHours":24}
```

`overlapHours` defaults to 24 and is limited to 1-720. During the overlap,
deliveries include both `X-PayD-Signature` and
`X-PayD-Signature-Previous`, each formatted as `sha256=<hex HMAC-SHA256>`.
Verify the exact raw request body with either active secret:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(rawBody, signature, secret) {
  const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const actualBytes = Buffer.from(signature ?? '');
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length &&
    timingSafeEqual(actualBytes, expectedBytes);
}
```

After the overlap expires, the old signature header is omitted automatically.
Keep the new secret active before allowing the overlap window to end.

# JWT Key Rotation with `kid` Headers

PayD supports zero-downtime JWT signing key rotation via `backend/src/utils/jwtSecurity.ts` (`JwtKeyring`). Every newly minted access or refresh token carries a `kid` (Key ID) in its JWT header, while previously active keys remain valid for verification until their configured grace window (`expiresAt`) elapses automatically.

## Environment Configuration

Single-key deployments continue to work unchanged using `JWT_SECRET` and `JWT_REFRESH_SECRET` (wrapped under `JWT_ACTIVE_KID`, defaulting to `"default"`, and `JWT_REFRESH_ACTIVE_KID`, defaulting to `"refresh-default"`).

For key rotation, supply a JSON array of key entries in `JWT_KEYS` (and/or `JWT_REFRESH_KEYS`):

```env
JWT_KEYS='[
  {
    "kid": "access-2026-q4",
    "secret": "<96-hex-char-new-secret>",
    "status": "active",
    "createdAt": "2026-12-20T00:00:00.000Z"
  },
  {
    "kid": "access-2026-q3",
    "secret": "<96-hex-char-previous-secret>",
    "status": "retiring",
    "createdAt": "2026-09-01T00:00:00.000Z",
    "expiresAt": "2026-12-21T00:00:00.000Z"
  }
]'
```

### Key Entry Fields

| Field | Required | Description |
|---|---|---|
| `kid` | Yes | Unique key identifier embedded in the JWT header (`header.kid`). |
| `secret` | Yes | High-entropy secret (minimum 32 chars; recommended 48 random bytes hex-encoded). |
| `status` | No | `"active"` (default) or `"retiring"`. New tokens are always signed with the newest non-expired `"active"` key. |
| `createdAt` | No | ISO-8601 string or epoch ms timestamp used to order keys newest-first. |
| `expiresAt` | No | ISO-8601 string or epoch ms timestamp. Once `Date.now() >= expiresAt`, the key is automatically pruned and rejected for both signing and verification. |

## Zero-Downtime Rotation Procedure

1. **Generate a new strong secret:**
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
2. **Publish the new active key alongside the retiring key:**
   - Add the new entry with a fresh unique `kid`, `"status": "active"`, and current `createdAt`.
   - Set the previous entry to `"status": "retiring"` and set `"expiresAt"` to `now + graceWindow` (at least `1h` for access tokens, `7d` for refresh tokens, plus clock-skew buffer).
   - Deploy/restart backend instances (or trigger a secrets reload).
   - **Behavior during grace window:**
     - All new tokens are signed with the new `kid`.
     - Existing tokens carrying the old `kid` (and legacy tokens without a `kid` header) verify cleanly against the retiring key.
3. **Automatic expiration & cleanup:**
   - As soon as `Date.now() >= expiresAt`, `JwtKeyring` automatically ignores and prunes the retired key — tokens signed with the old key immediately fail verification without requiring another deployment.
   - Remove the expired entry from `JWT_KEYS` / your secrets manager during your next configuration cleanup.

## Emergency Revocation

If a signing key is suspected to be compromised:
1. Immediately remove the compromised key entry from `JWT_KEYS` (or set its `expiresAt` to a timestamp in the past).
2. Add a freshly generated `"active"` key with a new `kid`.
3. Roll out immediately — all tokens signed by the compromised `kid` are rejected right away.

## Startup Validation

`assertJwtSecretsSecure` validates every key entry in `JWT_KEYS` and `JWT_REFRESH_KEYS` on server boot:
- Enforces minimum length (32 characters) and rejects known placeholder secrets.
- Rejects duplicate `kid` values.
- Guarantees at least one non-expired `"active"` signing key is available before accepting traffic.

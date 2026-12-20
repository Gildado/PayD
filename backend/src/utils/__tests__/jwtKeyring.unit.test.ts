import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import {
  JwtKeyring,
  checkJwtSecrets,
  createKeyringFromEnv,
  parseJwtKeysJson,
  resetKeyringCache,
  signAccessToken,
  verifyAccessToken,
} from '../jwtSecurity.js';

const strongSecret = () => crypto.randomBytes(48).toString('hex');

describe('JwtKeyring & kid key rotation (#1993)', () => {
  beforeEach(() => {
    resetKeyringCache();
  });

  it('signs with the newest active key and embeds its kid in the JWT header', () => {
    const t0 = Date.now();
    const keyV1 = strongSecret();
    const keyV2 = strongSecret();

    const keyring = new JwtKeyring(
      [
        { kid: 'k-v1', secret: keyV1, createdAt: t0 - 10_000, status: 'active' },
        { kid: 'k-v2', secret: keyV2, createdAt: t0, status: 'active' },
      ],
      { clock: () => t0 }
    );

    const token = keyring.sign({ id: 42, role: 'EMPLOYER' }, { expiresIn: '1h' });
    const decodedComplete = jwt.decode(token, { complete: true }) as {
      header: { kid?: string };
      payload: { id: number; role: string };
    };

    expect(decodedComplete.header.kid).toBe('k-v2');
    expect(keyring.verify<{ id: number; role: string }>(token, undefined, t0)).toMatchObject({
      id: 42,
      role: 'EMPLOYER',
    });
  });

  it('verifies tokens signed with the old key during the grace window and signs new tokens with the newest key', () => {
    let now = Date.now();
    const keyOld = strongSecret();
    const keyNew = strongSecret();
    const graceWindowMs = 60 * 60 * 1000; // 1 hour

    const keyring = new JwtKeyring(
      [{ kid: 'key-2026-11', secret: keyOld, createdAt: now, status: 'active' }],
      { clock: () => now }
    );

    // Issue token before rotation
    const oldToken = keyring.sign({ id: 101, organizationId: 7 }, { expiresIn: '2h' }, now);
    const oldHeader = (jwt.decode(oldToken, { complete: true }) as { header: { kid?: string } }).header;
    expect(oldHeader.kid).toBe('key-2026-11');

    // Rotate key with 1-hour grace window
    now += 5 * 60 * 1000;
    const activeMeta = keyring.rotateKey({ kid: 'key-2026-12', secret: keyNew }, graceWindowMs, now);
    expect(activeMeta.kid).toBe('key-2026-12');
    expect(activeMeta.isSigningKey).toBe(true);

    // Newly minted token uses the new kid
    const newToken = keyring.sign({ id: 102, organizationId: 7 }, { expiresIn: '2h' }, now);
    const newHeader = (jwt.decode(newToken, { complete: true }) as { header: { kid?: string } }).header;
    expect(newHeader.kid).toBe('key-2026-12');

    // Halfway through the grace window: both old and new tokens verify cleanly
    const duringGrace = now + 30 * 60 * 1000;
    expect(keyring.verify<{ id: number }>(oldToken, undefined, duringGrace).id).toBe(101);
    expect(keyring.verify<{ id: number }>(newToken, undefined, duringGrace).id).toBe(102);
  });

  it('automatically expires old keys once the grace window elapses', () => {
    const t0 = Date.now();
    let now = t0;
    const keyOld = strongSecret();
    const keyNew = strongSecret();
    const graceWindowMs = 30 * 60 * 1000; // 30 minutes

    const keyring = new JwtKeyring(
      [{ kid: 'key-1', secret: keyOld, createdAt: t0 }],
      { clock: () => now }
    );

    // Token itself has a long 4-hour exp, longer than the 30m key grace window
    const oldToken = keyring.sign({ id: 55 }, { expiresIn: '4h' }, now);

    // Rotate to key-2 with 30m grace window
    keyring.rotateKey({ kid: 'key-2', secret: keyNew }, graceWindowMs, now);
    const newToken = keyring.sign({ id: 56 }, { expiresIn: '4h' }, now);

    // 1 ms before expiry: old token still verifies
    now = t0 + graceWindowMs - 1;
    expect(keyring.verify<{ id: number }>(oldToken, undefined, now).id).toBe(55);

    // Exactly at expiry: old key expires automatically and old token is rejected
    now = t0 + graceWindowMs;
    expect(() => keyring.verify(oldToken, undefined, now)).toThrow(/unknown or expired/i);

    // New token continues to verify and expired key was pruned from metadata
    expect(keyring.verify<{ id: number }>(newToken, undefined, now).id).toBe(56);
    expect(keyring.listKeys(now).map((k) => k.kid)).toEqual(['key-2']);
  });

  it('supports legacy tokens without a kid header during migration while rejecting unknown kids', () => {
    const now = Date.now();
    const keyOld = strongSecret();
    const keyNew = strongSecret();

    const keyring = new JwtKeyring(
      [
        {
          kid: 'k-old',
          secret: keyOld,
          status: 'retiring',
          createdAt: now - 60_000,
          expiresAt: now + 60_000,
        },
        { kid: 'k-new', secret: keyNew, status: 'active', createdAt: now },
      ],
      { clock: () => now }
    );

    // Legacy token signed directly without a kid header
    const legacyToken = jwt.sign({ id: 77 }, keyOld, { expiresIn: '1h' });
    expect(keyring.verify<{ id: number }>(legacyToken, undefined, now).id).toBe(77);

    // Token claiming an unknown kid must NOT fall back to other keys
    const forgedKidToken = jwt.sign({ id: 88 }, keyNew, { keyid: 'unknown-kid', expiresIn: '1h' });
    expect(() => keyring.verify(forgedKidToken, undefined, now)).toThrow(/unknown or expired/i);
  });

  it('never leaks raw secrets in listKeys() metadata', () => {
    const secret = strongSecret();
    const keyring = new JwtKeyring([{ kid: 'k-safe', secret }]);
    const listed = keyring.listKeys();

    expect(listed).toHaveLength(1);
    expect(listed[0].kid).toBe('k-safe');
    expect(listed[0].isSigningKey).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(secret);
  });

  it('parses JWT_KEYS from env and supports end-to-end signAccessToken / verifyAccessToken', () => {
    const keyOld = strongSecret();
    const keyNew = strongSecret();
    const futureExpiry = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const env = {
      JWT_SECRET: keyNew,
      JWT_REFRESH_SECRET: strongSecret(),
      JWT_KEYS: JSON.stringify([
        { kid: 'rot-old', secret: keyOld, status: 'retiring', expiresAt: futureExpiry },
        { kid: 'rot-new', secret: keyNew, status: 'active', createdAt: new Date().toISOString() },
      ]),
    };

    expect(checkJwtSecrets(env).valid).toBe(true);

    // Sign a token with the retiring key directly and verify via verifyAccessToken
    const oldToken = jwt.sign({ id: 9, role: 'EMPLOYEE' }, keyOld, {
      keyid: 'rot-old',
      expiresIn: '30m',
    });
    expect(verifyAccessToken<{ id: number }>(oldToken, env).id).toBe(9);

    // New tokens signed via signAccessToken carry the active kid
    const freshToken = signAccessToken({ id: 10, role: 'EMPLOYER' }, env, { expiresIn: '30m' });
    const header = (jwt.decode(freshToken, { complete: true }) as { header: { kid?: string } }).header;
    expect(header.kid).toBe('rot-new');
    expect(verifyAccessToken<{ id: number }>(freshToken, env).id).toBe(10);
  });

  it('validates JWT_KEYS entries in checkJwtSecrets (weak secrets, duplicate kids, no active key)', () => {
    const validRefresh = strongSecret();
    const validSecret = strongSecret();

    const weakResult = checkJwtSecrets({
      JWT_SECRET: validSecret,
      JWT_REFRESH_SECRET: validRefresh,
      JWT_KEYS: JSON.stringify([{ kid: 'k1', secret: 'too-short' }]),
    });
    expect(weakResult.valid).toBe(false);
    expect(weakResult.errors.some((e) => e.includes('too short'))).toBe(true);

    const dupResult = checkJwtSecrets({
      JWT_SECRET: validSecret,
      JWT_REFRESH_SECRET: validRefresh,
      JWT_KEYS: JSON.stringify([
        { kid: 'dup', secret: strongSecret() },
        { kid: 'dup', secret: strongSecret() },
      ]),
    });
    expect(dupResult.valid).toBe(false);
    expect(dupResult.errors.some((e) => e.includes('duplicate kid'))).toBe(true);

    const expiredOnlyResult = checkJwtSecrets({
      JWT_SECRET: validSecret,
      JWT_REFRESH_SECRET: validRefresh,
      JWT_KEYS: JSON.stringify([
        {
          kid: 'expired',
          secret: strongSecret(),
          status: 'retiring',
          expiresAt: '2020-01-01T00:00:00.000Z',
        },
      ]),
    });
    expect(expiredOnlyResult.valid).toBe(false);
    expect(expiredOnlyResult.errors.some((e) => e.includes('No active'))).toBe(true);
  });

  it('falls back cleanly to JWT_SECRET when JWT_KEYS is unset', () => {
    const secret = strongSecret();
    const ring = createKeyringFromEnv({ JWT_SECRET: secret, JWT_ACTIVE_KID: 'primary-1' }, 'access');
    const token = ring.sign({ id: 3 }, { expiresIn: '1h' });
    const decoded = jwt.decode(token, { complete: true }) as { header: { kid?: string } };
    expect(decoded.header.kid).toBe('primary-1');
    expect(ring.verify<{ id: number }>(token).id).toBe(3);
    expect(() => parseJwtKeysJson('not-json', 'JWT_KEYS')).toThrow(/valid JSON/);
  });

  it('supports refresh token rotation independently of access token keyring', () => {
    let now = Date.now();
    const refreshOld = strongSecret();
    const refreshNew = strongSecret();

    const refreshRing = new JwtKeyring(
      [{ kid: 'ref-v1', secret: refreshOld, createdAt: now }],
      { clock: () => now }
    );
    const oldRefresh = refreshRing.sign({ id: 7 }, { expiresIn: '7d' }, now);

    refreshRing.rotateKey({ kid: 'ref-v2', secret: refreshNew }, 60_000, now);
    const newRefresh = refreshRing.sign({ id: 7 }, { expiresIn: '7d' }, now);

    // During grace window both refresh tokens verify
    expect(refreshRing.verify<{ id: number }>(oldRefresh, undefined, now + 30_000).id).toBe(7);
    expect(refreshRing.verify<{ id: number }>(newRefresh, undefined, now + 30_000).id).toBe(7);

    // After grace window elapses, old refresh key expires automatically
    now += 60_001;
    expect(() => refreshRing.verify(oldRefresh, undefined, now)).toThrow(/unknown or expired/i);
    expect(refreshRing.verify<{ id: number }>(newRefresh, undefined, now).id).toBe(7);
  });
});

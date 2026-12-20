/**
 * JWT Security Startup Validator (#457) & Keyring Rotation (#1993)
 *
 * 1. Startup validation: called once at server boot to guarantee JWT secrets
 *    (and any configured keyring entries) meet minimum entropy/length rules.
 * 2. Key rotation with `kid` headers: supports signing with the newest active
 *    key while continuing to verify tokens signed by retiring keys until their
 *    `expiresAt` grace window lapses automatically.
 */

import jwt from 'jsonwebtoken';
import logger from './logger.js';

const MIN_LENGTH = 32;
const DEFAULT_GRACE_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours

const KNOWN_WEAK_VALUES = new Set([
  'dev-jwt-secret',
  'dev-jwt-refresh-secret',
  'your_jwt_secret',
  'replace-with-a-long-random-secret',
  'replace-with-a-different-long-random-secret',
  'secret',
  'changeme',
]);

export interface JwtSecretValidationResult {
  valid: boolean;
  errors: string[];
}

export type JwtKeyStatus = 'active' | 'retiring';

export interface JwtKeyEntry {
  kid: string;
  secret: string;
  /** Epoch ms or ISO-8601 timestamp when the key was created (newest active key signs). */
  createdAt?: string | number;
  /** Epoch ms or ISO-8601 timestamp after which the key expires automatically. */
  expiresAt?: string | number;
  /** Key lifecycle state; defaults to 'active'. */
  status?: JwtKeyStatus;
}

export interface JwtKeyMetadata {
  kid: string;
  status: JwtKeyStatus;
  createdAtMs: number;
  expiresAtMs?: number;
  expired: boolean;
  isSigningKey: boolean;
}

interface NormalizedJwtKey {
  kid: string;
  secret: string;
  createdAtMs: number;
  expiresAtMs?: number;
  status: JwtKeyStatus;
  order: number;
}

export interface JwtKeyringOptions {
  clock?: () => number;
  defaultGraceWindowMs?: number;
}

export interface JwtKeyringEnv {
  JWT_SECRET?: string;
  JWT_REFRESH_SECRET?: string;
  JWT_ACTIVE_KID?: string;
  JWT_REFRESH_ACTIVE_KID?: string;
  JWT_KEYS?: string;
  JWT_REFRESH_KEYS?: string;
}

function parseTimestampMs(value: string | number | undefined, fieldName: string): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid ${fieldName}: must be a finite epoch millisecond timestamp`);
    }
    return value;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${fieldName}: "${value}" is not a valid ISO-8601 timestamp`);
  }
  return parsed;
}

function isKeyExpired(key: NormalizedJwtKey, now: number): boolean {
  return key.expiresAtMs !== undefined && now >= key.expiresAtMs;
}

/**
 * In-memory JWT keyring supporting `kid`-based key rotation and automatic
 * expiration of retired signing keys after a configurable grace window.
 */
export class JwtKeyring {
  private readonly clock: () => number;
  private readonly defaultGraceWindowMs: number;
  private keys: NormalizedJwtKey[] = [];
  private sequence = 0;

  constructor(entries: JwtKeyEntry[] = [], options: JwtKeyringOptions = {}) {
    this.clock = options.clock ?? (() => Date.now());
    this.defaultGraceWindowMs = options.defaultGraceWindowMs ?? DEFAULT_GRACE_WINDOW_MS;
    for (const entry of entries) {
      this.addKey(entry);
    }
  }

  /**
   * Add or replace a key in the keyring.
   */
  addKey(entry: JwtKeyEntry): void {
    const kid = entry.kid?.trim();
    if (!kid) {
      throw new Error('JWT key entry must specify a non-empty kid');
    }
    if (!entry.secret || entry.secret.trim().length === 0) {
      throw new Error(`JWT key "${kid}" must specify a non-empty secret`);
    }

    const createdAtMs = parseTimestampMs(entry.createdAt, `createdAt (${kid})`) ?? this.clock();
    const expiresAtMs = parseTimestampMs(entry.expiresAt, `expiresAt (${kid})`);
    const status: JwtKeyStatus = entry.status ?? 'active';

    const existingIdx = this.keys.findIndex((k) => k.kid === kid);
    const normalized: NormalizedJwtKey = {
      kid,
      secret: entry.secret,
      createdAtMs,
      expiresAtMs,
      status,
      order: ++this.sequence,
    };

    if (existingIdx >= 0) {
      this.keys[existingIdx] = normalized;
    } else {
      this.keys.push(normalized);
    }
  }

  /**
   * Remove all keys whose `expiresAt` timestamp has elapsed.
   */
  pruneExpired(now: number = this.clock()): string[] {
    const removed: string[] = [];
    this.keys = this.keys.filter((key) => {
      if (isKeyExpired(key, now)) {
        removed.push(key.kid);
        return false;
      }
      return true;
    });
    return removed;
  }

  /**
   * Rotate to a new active signing key. Existing active keys transition to
   * `retiring` and automatically expire after `graceWindowMs`.
   */
  rotateKey(
    newKey: { kid: string; secret: string; createdAt?: string | number; expiresAt?: string | number },
    graceWindowMs: number = this.defaultGraceWindowMs,
    now: number = this.clock()
  ): JwtKeyMetadata {
    if (!Number.isFinite(graceWindowMs) || graceWindowMs < 0) {
      throw new Error('graceWindowMs must be a non-negative finite number');
    }
    const kid = newKey.kid?.trim();
    if (!kid) {
      throw new Error('New signing key must specify a non-empty kid');
    }
    if (this.keys.some((k) => k.kid === kid)) {
      throw new Error(`JWT key "${kid}" already exists in the keyring; choose a new unique kid`);
    }

    this.pruneExpired(now);

    const graceExpiry = now + graceWindowMs;
    for (const existing of this.keys) {
      existing.status = 'retiring';
      if (existing.expiresAtMs === undefined || existing.expiresAtMs > graceExpiry) {
        existing.expiresAtMs = graceExpiry;
      }
    }

    this.addKey({
      kid,
      secret: newKey.secret,
      createdAt: newKey.createdAt ?? now,
      expiresAt: newKey.expiresAt,
      status: 'active',
    });

    const active = this.getActiveSigningKey(now);
    return {
      kid: active.kid,
      status: active.status,
      createdAtMs: active.createdAtMs,
      expiresAtMs: active.expiresAtMs,
      expired: false,
      isSigningKey: true,
    };
  }

  /**
   * Return the newest non-expired active key used to sign new tokens.
   */
  getActiveSigningKey(now: number = this.clock()): { kid: string; secret: string; status: JwtKeyStatus; createdAtMs: number; expiresAtMs?: number } {
    this.pruneExpired(now);
    const activeCandidates = this.keys
      .filter((k) => !isKeyExpired(k, now) && k.status === 'active')
      .sort((a, b) => b.createdAtMs - a.createdAtMs || b.order - a.order);

    if (activeCandidates.length === 0) {
      throw new Error('No active, non-expired JWT signing key available in keyring');
    }

    const newest = activeCandidates[0];
    return {
      kid: newest.kid,
      secret: newest.secret,
      status: newest.status,
      createdAtMs: newest.createdAtMs,
      expiresAtMs: newest.expiresAtMs,
    };
  }

  /**
   * Resolve candidate non-expired verification keys for a token header `kid`.
   * - If `kid` is provided: returns only that exact key if present and unexpired.
   * - If `kid` is absent (legacy token): returns all unexpired keys newest-first.
   */
  getVerificationKeys(kid?: string, now: number = this.clock()): Array<{ kid: string; secret: string }> {
    this.pruneExpired(now);

    if (kid !== undefined && kid !== '') {
      const match = this.keys.find((k) => k.kid === kid && !isKeyExpired(k, now));
      return match ? [{ kid: match.kid, secret: match.secret }] : [];
    }

    return [...this.keys]
      .filter((k) => !isKeyExpired(k, now))
      .sort((a, b) => {
        if (a.status !== b.status) {
          return a.status === 'active' ? -1 : 1;
        }
        return b.createdAtMs - a.createdAtMs || b.order - a.order;
      })
      .map((k) => ({ kid: k.kid, secret: k.secret }));
  }

  /**
   * Sign a payload using the newest active key and embed its `kid` header.
   */
  sign<T extends string | Buffer | object>(
    payload: T,
    options?: jwt.SignOptions,
    now?: number
  ): string {
    const activeKey = this.getActiveSigningKey(now);
    const signOptions: jwt.SignOptions = {
      ...options,
      keyid: options?.keyid ?? activeKey.kid,
    };
    return jwt.sign(payload, activeKey.secret, signOptions);
  }

  /**
   * Verify a JWT against the key indicated by its `kid` header (or all
   * non-expired keys when verifying a legacy token without `kid`).
   */
  verify<T = jwt.JwtPayload>(
    token: string,
    options?: jwt.VerifyOptions,
    now?: number
  ): T {
    const effectiveNow = now ?? this.clock();

    let kid: string | undefined;
    if (typeof jwt.decode === 'function') {
      const decodedComplete = jwt.decode(token, { complete: true });
      if (
        decodedComplete &&
        typeof decodedComplete === 'object' &&
        'header' in decodedComplete &&
        decodedComplete.header &&
        typeof decodedComplete.header.kid === 'string'
      ) {
        kid = decodedComplete.header.kid;
      }
    }

    const candidates = this.getVerificationKeys(kid, effectiveNow);
    if (candidates.length === 0) {
      const reason = kid
        ? `JWT signing key "${kid}" is unknown or expired`
        : 'No valid JWT verification keys available';
      throw new Error(reason);
    }

    const verifyOptions: jwt.VerifyOptions | undefined =
      now !== undefined
        ? { ...options, clockTimestamp: options?.clockTimestamp ?? Math.floor(now / 1000) }
        : options;

    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        if (verifyOptions === undefined) {
          return jwt.verify(token, candidate.secret) as T;
        }
        return jwt.verify(token, candidate.secret, verifyOptions) as T;
      } catch (err) {
        lastError = err;
        // If a specific kid matched, never try any other key.
        if (kid) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error('Invalid or expired token');
  }

  /**
   * Return non-sensitive key metadata for operational inspection/health checks.
   */
  listKeys(now: number = this.clock()): JwtKeyMetadata[] {
    let activeKid: string | undefined;
    try {
      activeKid = this.getActiveSigningKey(now).kid;
    } catch {
      activeKid = undefined;
    }

    return this.keys.map((key) => ({
      kid: key.kid,
      status: key.status,
      createdAtMs: key.createdAtMs,
      expiresAtMs: key.expiresAtMs,
      expired: isKeyExpired(key, now),
      isSigningKey: key.kid === activeKid,
    }));
  }
}

/**
 * Parse a JSON-encoded keyring env var (`JWT_KEYS` / `JWT_REFRESH_KEYS`).
 */
export function parseJwtKeysJson(raw: string, envName: string): JwtKeyEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `${envName} must be valid JSON array of { kid, secret, createdAt?, expiresAt?, status? }: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`${envName} must be a non-empty JSON array of key entries`);
  }

  return parsed.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`${envName}[${idx}] must be an object`);
    }
    const record = item as Record<string, unknown>;
    if (typeof record.kid !== 'string' || record.kid.trim().length === 0) {
      throw new Error(`${envName}[${idx}].kid must be a non-empty string`);
    }
    if (typeof record.secret !== 'string' || record.secret.trim().length === 0) {
      throw new Error(`${envName}[${idx}].secret must be a non-empty string`);
    }
    if (
      record.status !== undefined &&
      record.status !== 'active' &&
      record.status !== 'retiring'
    ) {
      throw new Error(`${envName}[${idx}].status must be "active" or "retiring"`);
    }
    return {
      kid: record.kid.trim(),
      secret: record.secret,
      createdAt:
        typeof record.createdAt === 'string' || typeof record.createdAt === 'number'
          ? record.createdAt
          : undefined,
      expiresAt:
        typeof record.expiresAt === 'string' || typeof record.expiresAt === 'number'
          ? record.expiresAt
          : undefined,
      status: record.status as JwtKeyStatus | undefined,
    };
  });
}

/**
 * Build a `JwtKeyring` from environment variables.
 * Uses `JWT_KEYS` / `JWT_REFRESH_KEYS` when present; otherwise wraps the single
 * `JWT_SECRET` / `JWT_REFRESH_SECRET` under `JWT_ACTIVE_KID` (default `'default'`).
 */
export function createKeyringFromEnv(
  env: JwtKeyringEnv,
  kind: 'access' | 'refresh' = 'access',
  options?: JwtKeyringOptions
): JwtKeyring {
  const keysJson = kind === 'access' ? env.JWT_KEYS : env.JWT_REFRESH_KEYS;
  const keysEnvName = kind === 'access' ? 'JWT_KEYS' : 'JWT_REFRESH_KEYS';
  const fallbackSecret = kind === 'access' ? env.JWT_SECRET : env.JWT_REFRESH_SECRET;
  const fallbackKid =
    (kind === 'access' ? env.JWT_ACTIVE_KID : env.JWT_REFRESH_ACTIVE_KID)?.trim() ||
    (kind === 'access' ? 'default' : 'refresh-default');

  if (keysJson && keysJson.trim().length > 0) {
    const entries = parseJwtKeysJson(keysJson, keysEnvName);
    return new JwtKeyring(entries, options);
  }

  if (!fallbackSecret || fallbackSecret.trim().length === 0) {
    return new JwtKeyring([], options);
  }

  return new JwtKeyring(
    [{ kid: fallbackKid, secret: fallbackSecret, status: 'active', createdAt: 0 }],
    options
  );
}

/**
 * Validate a single JWT secret value.
 */
export function validateJwtSecret(name: string, value: string | undefined): string[] {
  const errors: string[] = [];

  if (!value || value.trim().length === 0) {
    errors.push(
      `${name} is not set. Set it to a cryptographically random string of at least ${MIN_LENGTH} characters.`
    );
    return errors;
  }

  if (value.length < MIN_LENGTH) {
    errors.push(`${name} is too short (${value.length} chars). Minimum is ${MIN_LENGTH} characters.`);
  }

  if (KNOWN_WEAK_VALUES.has(value.toLowerCase())) {
    errors.push(
      `${name} contains a known placeholder value. Generate a strong random secret: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
    );
  }

  return errors;
}

/**
 * Validate all entries of a configured JSON keyring env var.
 */
export function validateJwtKeyringEnv(
  envName: string,
  rawJson: string | undefined,
  now: number = Date.now()
): string[] {
  if (!rawJson || rawJson.trim().length === 0) {
    return [];
  }

  const errors: string[] = [];
  let entries: JwtKeyEntry[];
  try {
    entries = parseJwtKeysJson(rawJson, envName);
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  }

  const seenKids = new Set<string>();
  for (const entry of entries) {
    if (seenKids.has(entry.kid)) {
      errors.push(`${envName} contains duplicate kid "${entry.kid}". Each key must have a unique kid.`);
    }
    seenKids.add(entry.kid);
    errors.push(...validateJwtSecret(`${envName}[kid=${entry.kid}]`, entry.secret));
  }

  try {
    const ring = new JwtKeyring(entries, { clock: () => now });
    ring.getActiveSigningKey(now);
  } catch (err) {
    errors.push(`${envName}: ${err instanceof Error ? err.message : String(err)}`);
  }

  return errors;
}

/**
 * Validate that JWT_SECRET and JWT_REFRESH_SECRET are distinct.
 */
export function validateSecretsAreDistinct(
  jwtSecret: string | undefined,
  refreshSecret: string | undefined
): string[] {
  const errors: string[] = [];
  if (jwtSecret && refreshSecret && jwtSecret === refreshSecret) {
    errors.push(
      'JWT_SECRET and JWT_REFRESH_SECRET must be different values. Using the same secret for both weakens token security.'
    );
  }
  return errors;
}

/**
 * Run all JWT secret checks (single secrets + optional rotation keyrings).
 * Returns a result object instead of throwing so the caller decides whether
 * to exit or only warn (useful in tests).
 */
export function checkJwtSecrets(env: JwtKeyringEnv): JwtSecretValidationResult {
  const errors: string[] = [
    ...validateJwtSecret('JWT_SECRET', env.JWT_SECRET),
    ...validateJwtSecret('JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET),
    ...validateSecretsAreDistinct(env.JWT_SECRET, env.JWT_REFRESH_SECRET),
    ...validateJwtKeyringEnv('JWT_KEYS', env.JWT_KEYS),
    ...validateJwtKeyringEnv('JWT_REFRESH_KEYS', env.JWT_REFRESH_KEYS),
  ];

  return { valid: errors.length === 0, errors };
}

/**
 * Call at server startup. Logs actionable errors and exits if secrets are
 * insecure. Pass `exitFn` to override `process.exit` in tests.
 */
export function assertJwtSecretsSecure(
  env: JwtKeyringEnv,
  exitFn: (code: number) => never = process.exit
): void {
  const result = checkJwtSecrets(env);

  if (!result.valid) {
    logger.error('=== STARTUP ABORTED: Insecure JWT configuration ===');
    result.errors.forEach((msg) => logger.error(`  • ${msg}`));
    logger.error('Fix the above issues in your .env file and restart the server.');
    logger.error(
      'Generate secrets: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"'
    );
    exitFn(1);
  }
}

// ── Shared runtime keyring helpers ────────────────────────────────────────────

let cachedAccessSignature = '';
let cachedAccessKeyring: JwtKeyring | null = null;
let cachedRefreshSignature = '';
let cachedRefreshKeyring: JwtKeyring | null = null;

function keyringSignature(env: JwtKeyringEnv, kind: 'access' | 'refresh'): string {
  return kind === 'access'
    ? `${env.JWT_KEYS ?? ''}|${env.JWT_ACTIVE_KID ?? ''}|${env.JWT_SECRET ?? ''}`
    : `${env.JWT_REFRESH_KEYS ?? ''}|${env.JWT_REFRESH_ACTIVE_KID ?? ''}|${env.JWT_REFRESH_SECRET ?? ''}`;
}

export function getAccessKeyring(env: JwtKeyringEnv): JwtKeyring {
  const sig = keyringSignature(env, 'access');
  if (!cachedAccessKeyring || cachedAccessSignature !== sig) {
    cachedAccessKeyring = createKeyringFromEnv(env, 'access');
    cachedAccessSignature = sig;
  }
  return cachedAccessKeyring;
}

export function getRefreshKeyring(env: JwtKeyringEnv): JwtKeyring {
  const sig = keyringSignature(env, 'refresh');
  if (!cachedRefreshKeyring || cachedRefreshSignature !== sig) {
    cachedRefreshKeyring = createKeyringFromEnv(env, 'refresh');
    cachedRefreshSignature = sig;
  }
  return cachedRefreshKeyring;
}

export function resetKeyringCache(): void {
  cachedAccessKeyring = null;
  cachedAccessSignature = '';
  cachedRefreshKeyring = null;
  cachedRefreshSignature = '';
}

export function signAccessToken<T extends string | Buffer | object>(
  payload: T,
  env: JwtKeyringEnv,
  options?: jwt.SignOptions
): string {
  return getAccessKeyring(env).sign(payload, options);
}

export function verifyAccessToken<T = jwt.JwtPayload>(
  token: string,
  env: JwtKeyringEnv,
  options?: jwt.VerifyOptions
): T {
  return getAccessKeyring(env).verify<T>(token, options);
}

export function signRefreshToken<T extends string | Buffer | object>(
  payload: T,
  env: JwtKeyringEnv,
  options?: jwt.SignOptions
): string {
  return getRefreshKeyring(env).sign(payload, options);
}

export function verifyRefreshTokenWithKeyring<T = jwt.JwtPayload>(
  token: string,
  env: JwtKeyringEnv,
  options?: jwt.VerifyOptions
): T {
  return getRefreshKeyring(env).verify<T>(token, options);
}

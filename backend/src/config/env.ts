import { z } from 'zod';
import dotenv from 'dotenv';
import { loadProductionSecrets } from './secretsManager.js';
import logger from '../utils/logger.js';

dotenv.config();

let loadedSecrets: Record<string, string> = {};

const MIN_JWT_SECRET_LENGTH = 32;
const disallowedJwtSecretValues = new Set([
  'dev-jwt-secret',
  'dev-jwt-refresh-secret',
  'your_jwt_secret',
  'replace-with-a-long-random-secret',
  'replace-with-a-different-long-random-secret',
]);

const jwtSecretSchema = (name: string) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() : ''),
    z
      .string()
      .min(1, `${name} must be set in the environment`)
      .min(MIN_JWT_SECRET_LENGTH, `${name} must be at least ${MIN_JWT_SECRET_LENGTH} characters long`)
      .refine(
        (value) => !disallowedJwtSecretValues.has(value),
        `${name} must be replaced with a strong random value`
      )
  );

const envSchema = z.object({
  PORT: z.string().default('3000'),
  SECRETS_MANAGER_ENABLED: z.enum(['true', 'false']).default('false'),
  SECRETS_MANAGER_PROVIDER: z.enum(['env', 'aws']).default('env'),
  SECRETS_MANAGER_AWS_REGION: z.string().optional(),
  DATABASE_URL: z.string().default('postgres://localhost:5432/payd_test'),
  DB_POOL_MIN: z.string().default('2'),
  DB_POOL_MAX: z.string().default('20'),
  DB_IDLE_TIMEOUT_MS: z.string().default('30000'),
  DB_CONNECTION_TIMEOUT_MS: z.string().default('5000'),
  DB_STATEMENT_TIMEOUT_MS: z.string().default('30000'),
  DB_QUERY_TIMEOUT_MS: z.string().default('30000'),
  // Per-class statement timeouts (#1811). Applied with SET LOCAL inside a transaction
  // by runWithQueryClass(); see src/config/queryTimeouts.ts for bounds and validation.
  DB_INTERACTIVE_STATEMENT_TIMEOUT_MS: z.string().default('5000'),
  DB_REPORTING_STATEMENT_TIMEOUT_MS: z.string().default('120000'),
  REDIS_URL: z.string().optional(),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().optional(),
  CORS_ALLOWED_ORIGINS: z.string().optional(),
  THROTTLING_TPM: z.string().default('100'),
  THROTTLING_MAX_QUEUE_SIZE: z.string().default('1000'),
  THROTTLING_REFILL_INTERVAL_MS: z.string().default('1000'),
  RATE_LIMIT_AUTH_WINDOW_MS: z.string().default('900000'),
  RATE_LIMIT_AUTH_MAX: z.string().default('10'),
  RATE_LIMIT_API_WINDOW_MS: z.string().default('60000'),
  RATE_LIMIT_API_MAX: z.string().default('100'),
  RATE_LIMIT_DATA_WINDOW_MS: z.string().default('60000'),
  RATE_LIMIT_DATA_MAX: z.string().default('200'),
  NOTIFICATION_EMAIL_RATE_LIMIT_PER_MINUTE: z
    .string()
    .regex(/^[1-9]\d*$/, 'NOTIFICATION_EMAIL_RATE_LIMIT_PER_MINUTE must be a positive integer')
    .default('60'),
  JWT_SECRET: jwtSecretSchema('JWT_SECRET'),
  JWT_REFRESH_SECRET: jwtSecretSchema('JWT_REFRESH_SECRET'),
  // Email notification configuration
  EMAIL_PROVIDER: z.enum(['resend', 'sendgrid']).default('resend'),
  EMAIL_FROM_ADDRESS: z.string().default('noreply@payd.example.com'),
  EMAIL_FROM_NAME: z.string().default('PayD Payroll System'),
  EMAIL_SOFT_BOUNCE_SUPPRESSION_THRESHOLD: z
    .string()
    .regex(/^[1-9]\d*$/, 'EMAIL_SOFT_BOUNCE_SUPPRESSION_THRESHOLD must be a positive integer')
    .default('3'),
  NOTIFICATION_DIGEST_ENABLED: z.enum(['true', 'false']).default('true'),
  NOTIFICATION_DIGEST_WINDOW_MS: z
    .string()
    .regex(/^[1-9]\d*$/, 'NOTIFICATION_DIGEST_WINDOW_MS must be a positive integer')
    .default('300000'),
  NOTIFICATION_DIGEST_MAX_ITEMS: z
    .string()
    .regex(/^[1-9]\d*$/, 'NOTIFICATION_DIGEST_MAX_ITEMS must be a positive integer')
    .default('20'),
  RESEND_API_KEY: z.string().optional(),
  SENDGRID_API_KEY: z.string().optional(),
  SENDGRID_WEBHOOK_PUBLIC_KEY: z.string().optional(),
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  SKIP_WEBHOOK_VERIFICATION: z.enum(['true', 'false']).default('false'),
  STELLAR_EXPLORER_URL: z.string().default('https://stellar.expert/explorer/testnet/tx'),
  STELLAR_NETWORK: z.enum(['testnet', 'mainnet', 'public']).default('testnet'),
  STELLAR_HORIZON_URL: z.string().optional(),
  STELLAR_SOROBAN_RPC_URL: z.string().optional(),
  STELLAR_MAX_RETRIES: z.string().default('3'),
  STELLAR_RETRY_DELAY_MS: z.string().default('1000'),
  STELLAR_RETRY_DELAY_MAX_MS: z.string().default('10000'),
  IDEMPOTENCY_TTL_SECONDS: z.string().default('86400'),
  WEBHOOK_CONSECUTIVE_FAILURE_THRESHOLD: z
    .string()
    .regex(/^[1-9]\d*$/, 'WEBHOOK_CONSECUTIVE_FAILURE_THRESHOLD must be a positive integer')
    .default('5'),
  PAGINATION_MAX_PAGE_SIZE: z
    .string()
    .regex(/^[1-9]\d*$/, 'PAGINATION_MAX_PAGE_SIZE must be a positive integer')
    .default('500'),
}).refine((env) => env.JWT_SECRET !== env.JWT_REFRESH_SECRET, {
  message: 'JWT_REFRESH_SECRET must be different from JWT_SECRET',
  path: ['JWT_REFRESH_SECRET'],
});

export const parseEnv = (env: NodeJS.ProcessEnv = process.env) => {
  const parsed = envSchema.parse(env);
  return { ...parsed, ...loadedSecrets };
};

export async function initializeConfig(): Promise<void> {
  const secretsEnabled = process.env.SECRETS_MANAGER_ENABLED === 'true';
  const provider = process.env.SECRETS_MANAGER_PROVIDER || 'env';
  const region = process.env.SECRETS_MANAGER_AWS_REGION || 'us-east-1';

  if (secretsEnabled && provider === 'aws') {
    try {
      loadedSecrets = await loadProductionSecrets({
        provider: 'aws',
        awsRegion: region,
      });
      logger.info('Secrets loaded from AWS Secrets Manager', { provider, region });
    } catch (error) {
      logger.error('Failed to load secrets from AWS Secrets Manager', error);
      throw error;
    }
  }
}

export const config = parseEnv(process.env);

export const getThrottlingConfig = () => ({
  tpm: parseInt(config.THROTTLING_TPM, 10),
  maxQueueSize: parseInt(config.THROTTLING_MAX_QUEUE_SIZE, 10),
  refillIntervalMs: parseInt(config.THROTTLING_REFILL_INTERVAL_MS, 10),
});

export const getIdempotencyTtlSeconds = (): number =>
  parseInt(config.IDEMPOTENCY_TTL_SECONDS, 10);

export const getRateLimitConfig = () => ({
  auth: {
    windowMs: parseInt(config.RATE_LIMIT_AUTH_WINDOW_MS, 10),
    maxRequests: parseInt(config.RATE_LIMIT_AUTH_MAX, 10),
  },
  api: {
    windowMs: parseInt(config.RATE_LIMIT_API_WINDOW_MS, 10),
    maxRequests: parseInt(config.RATE_LIMIT_API_MAX, 10),
  },
  data: {
    windowMs: parseInt(config.RATE_LIMIT_DATA_WINDOW_MS, 10),
    maxRequests: parseInt(config.RATE_LIMIT_DATA_MAX, 10),
  },
});

export const getNotificationRateLimitConfig = () => ({
  email: {
    max: parseInt(config.NOTIFICATION_EMAIL_RATE_LIMIT_PER_MINUTE, 10),
    duration: 60_000,
  },
});

export const getEmailSuppressionConfig = () => ({
  softBounceThreshold: parseInt(config.EMAIL_SOFT_BOUNCE_SUPPRESSION_THRESHOLD, 10),
});

export const getNotificationDigestConfig = () => {
  const windowMs = parseInt(config.NOTIFICATION_DIGEST_WINDOW_MS, 10);
  const maxItemsPerDigest = parseInt(config.NOTIFICATION_DIGEST_MAX_ITEMS, 10);
  return {
    enabled: config.NOTIFICATION_DIGEST_ENABLED === 'true',
    windowMs: Number.isFinite(windowMs) && windowMs >= 1000 ? windowMs : 300_000,
    maxItemsPerDigest:
      Number.isFinite(maxItemsPerDigest) && maxItemsPerDigest >= 1 ? maxItemsPerDigest : 20,
  };
};

export const getPoolConfig = () => ({
  min: parseInt(config.DB_POOL_MIN, 10),
  max: parseInt(config.DB_POOL_MAX, 10),
  idleTimeoutMillis: parseInt(config.DB_IDLE_TIMEOUT_MS, 10),
  connectionTimeoutMillis: parseInt(config.DB_CONNECTION_TIMEOUT_MS, 10),
  statementTimeout: parseInt(config.DB_STATEMENT_TIMEOUT_MS, 10),
  queryTimeout: parseInt(config.DB_QUERY_TIMEOUT_MS, 10),
});

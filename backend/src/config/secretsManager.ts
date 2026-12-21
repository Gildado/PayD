import logger from '../utils/logger.js';

type SecretsProvider = 'env' | 'aws';

interface SecretsConfig {
  provider: SecretsProvider;
  awsRegion?: string;
  cacheTtlMs?: number;
  onRotation?: (secretName: string, oldValue: string, newValue: string) => void;
}

const cache = new Map<string, { value: string; expiresAt: number }>();

let secretsClient: any = null;

// List of secret patterns that should never appear in logs
const SECRET_PATTERNS = [
  /password\s*[:=]\s*\S+/gi,
  /secret\s*[:=]\s*\S+/gi,
  /api[_-]?key\s*[:=]\s*\S+/gi,
  /token\s*[:=]\s*\S+/gi,
  /jwt[_-]?secret\s*[:=]\s*\S+/gi,
  /database[_-]?url\s*[:=]\s*\S+/gi,
  /redis[_-]?url\s*[:=]\s*\S+/gi,
];

/**
 * Redacts potential secret values from a string to prevent leaks in logs.
 * This is a defence-in-depth measure to ensure secrets never reach logs.
 */
export function redactSecrets(input: string): string {
  let redacted = input;
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, (match) => {
      const parts = match.split('=');
      if (parts.length === 2) {
        return `${parts[0]}=***REDACTED***`;
      }
      const colonParts = match.split(':');
      if (colonParts.length === 2) {
        return `${colonParts[0]}:***REDACTED***`;
      }
      return '***REDACTED***';
    });
  }
  return redacted;
}

async function initAwsClient(region: string): Promise<any> {
  if (secretsClient) {
    return secretsClient;
  }

  try {
    const { SecretsManagerClient, GetSecretValueCommand } = await import(
      '@aws-sdk/client-secrets-manager'
    );
    secretsClient = { SecretsManagerClient, GetSecretValueCommand };
    return secretsClient;
  } catch {
    throw new Error('AWS SDK not available. Install @aws-sdk/client-secrets-manager or use env provider');
  }
}

async function getAwsSecret(secretName: string, region: string, config?: SecretsConfig): Promise<string> {
  const cached = cache.get(secretName);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const { SecretsManagerClient, GetSecretValueCommand } = await initAwsClient(region);
  const client = new SecretsManagerClient({ region });
  const command = new GetSecretValueCommand({ SecretId: secretName });

  try {
    const response = await client.send(command);
    const value = response.SecretString || response.SecretBinary;

    if (typeof value !== 'string') {
      throw new Error(`Invalid secret value for ${secretName}`);
    }

    const oldValue = cached?.value;
    const newValue = value;

    cache.set(secretName, {
      value: newValue,
      expiresAt: Date.now() + (3600 * 1000), // 1 hour cache
    });

    // Invoke rotation callback if value changed and callback is provided
    if (config?.onRotation && oldValue && oldValue !== newValue) {
      try {
        config.onRotation(secretName, oldValue, newValue);
      } catch (callbackError) {
        logger.error('Secret rotation callback failed', { secretName, error: callbackError });
      }
    }

    return newValue;
  } catch (error) {
    throw new Error(`Failed to retrieve secret ${secretName}: ${error}`);
  }
}

function getEnvSecret(secretName: string): string {
  const value = process.env[secretName];
  if (!value) {
    throw new Error(`Secret ${secretName} not found in environment`);
  }
  return value;
}

export async function getSecret(
  secretName: string,
  config: SecretsConfig
): Promise<string> {
  if (config.provider === 'aws') {
    if (!config.awsRegion) {
      throw new Error('awsRegion is required for AWS Secrets Manager');
    }
    return getAwsSecret(secretName, config.awsRegion, config);
  }
  return getEnvSecret(secretName);
}

export async function loadProductionSecrets(config: SecretsConfig): Promise<Record<string, string>> {
  const secrets: Record<string, string> = {};
  const requiredSecrets = [
    'DATABASE_URL',
    'JWT_SECRET',
    'JWT_REFRESH_SECRET',
    'REDIS_URL',
  ];

  for (const secretName of requiredSecrets) {
    try {
      secrets[secretName] = await getSecret(secretName, config);
    } catch (error) {
      logger.error(`Failed to load secret ${secretName}`, error);
      if (config.provider === 'aws') {
        // In production (AWS), fail hard if a required secret is missing
        throw error;
      }
    }
  }

  return secrets;
}

export function clearSecretsCache(): void {
  cache.clear();
}

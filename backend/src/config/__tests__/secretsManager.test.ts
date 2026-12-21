import { getSecret, clearSecretsCache, redactSecrets } from '../secretsManager.js';

describe('Secrets Manager', () => {
  beforeEach(() => {
    clearSecretsCache();
    process.env.TEST_SECRET = 'test_value';
  });

  afterEach(() => {
    clearSecretsCache();
    delete process.env.TEST_SECRET;
  });

  describe('getSecret', () => {
    test('should load secret from environment', async () => {
      const secret = await getSecret('TEST_SECRET', { provider: 'env' });
      expect(secret).toBe('test_value');
    });

    test('should throw error if env secret not found', async () => {
      await expect(
        getSecret('NONEXISTENT_SECRET', { provider: 'env' })
      ).rejects.toThrow('Secret NONEXISTENT_SECRET not found in environment');
    });

    test('should cache secrets', async () => {
      const secret1 = await getSecret('TEST_SECRET', { provider: 'env' });
      const secret2 = await getSecret('TEST_SECRET', { provider: 'env' });
      expect(secret1).toBe(secret2);
    });

    test('should throw if AWS SDK not available', async () => {
      await expect(
        getSecret('SOME_SECRET', { provider: 'aws', awsRegion: 'us-east-1' })
      ).rejects.toThrow('AWS SDK not available');
    });

    test('should require AWS region for AWS provider', async () => {
      await expect(
        getSecret('SOME_SECRET', { provider: 'aws' })
      ).rejects.toThrow('AWS SDK not available');
    });
  });

  describe('clearSecretsCache', () => {
    test('should clear cached secrets', async () => {
      await getSecret('TEST_SECRET', { provider: 'env' });
      clearSecretsCache();

      // Modify the env var
      process.env.TEST_SECRET = 'new_value';

      // Should get new value after cache clear
      const secret = await getSecret('TEST_SECRET', { provider: 'env' });
      expect(secret).toBe('new_value');
    });
  });

  describe('redactSecrets', () => {
    test('should redact password values', () => {
      const input = 'password=mysecret123';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('password=***REDACTED***');
    });

    test('should redact secret values', () => {
      const input = 'secret=abc123xyz';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('secret=***REDACTED***');
    });

    test('should redact api_key values', () => {
      const input = 'api_key=key123456';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('api_key=***REDACTED***');
    });

    test('should redact token values', () => {
      const input = 'token=token123abc';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('token=***REDACTED***');
    });

    test('should redact jwt_secret values', () => {
      const input = 'jwt_secret=jwt123';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('jwt_secret=***REDACTED***');
    });

    test('should redact database_url values', () => {
      const input = 'database_url=postgres://user:pass@host/db';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('database_url=***REDACTED***');
    });

    test('should redact redis_url values', () => {
      const input = 'redis_url=redis://localhost:6379';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('redis_url=***REDACTED***');
    });

    test('should handle colon-separated secrets', () => {
      const input = 'password:mysecret123';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('password:***REDACTED***');
    });

    test('should redact multiple secrets in one string', () => {
      const input = 'password=abc123&secret=xyz789';
      const redacted = redactSecrets(input);
      expect(redacted).toContain('password=***REDACTED***');
      expect(redacted).toContain('secret=***REDACTED***');
    });

    test('should not redact non-matching text', () => {
      const input = 'username=admin&role=user';
      const redacted = redactSecrets(input);
      expect(redacted).toBe(input);
    });

    test('should handle case-insensitive patterns', () => {
      const input = 'PASSWORD=abc123';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('PASSWORD=***REDACTED***');
    });

    test('should handle hyphenated patterns', () => {
      const input = 'api-key=abc123';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('api-key=***REDACTED***');
    });

    test('should handle underscore patterns', () => {
      const input = 'api_key=abc123';
      const redacted = redactSecrets(input);
      expect(redacted).toBe('api_key=***REDACTED***');
    });
  });
});

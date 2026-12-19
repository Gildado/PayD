// SPDX-License-Identifier: MIT

export interface CacheAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(keys: string[]): Promise<void>;
  smembers?(key: string): Promise<string[]>;
  sadd?(key: string, members: string[]): Promise<void>;
}

export interface CacheSetOptions {
  tenantId: string;
  key: string;
  value: unknown;
  ttlSeconds?: number;
  tags?: string[];
}

export class InMemoryCacheAdapter implements CacheAdapter {
  private readonly entries = new Map<string, { value: string; expiresAt?: number }>();
  private readonly sets = new Map<string, Set<string>>();

  async get(key: string): Promise<string | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== undefined && Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const expiresAt =
      ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : undefined;
    this.entries.set(key, { value, expiresAt });
  }

  async del(keys: string[]): Promise<void> {
    for (const key of keys) {
      this.entries.delete(key);
      this.sets.delete(key);
    }
  }

  async smembers(key: string): Promise<string[]> {
    return Array.from(this.sets.get(key) ?? []);
  }

  async sadd(key: string, members: string[]): Promise<void> {
    const bucket = this.sets.get(key) ?? new Set<string>();
    for (const member of members) {
      bucket.add(member);
    }
    this.sets.set(key, bucket);
  }
}

export function formatTenantCacheKey(tenantId: string, key: string): string {
  const normalizedTenant = tenantId.trim();
  const normalizedKey = key.trim();
  if (!normalizedTenant || normalizedTenant.includes(':')) {
    throw new Error('Invalid tenantId for cache key namespace');
  }
  if (!normalizedKey) {
    throw new Error('Cache key must be non-empty');
  }
  return `tenant:${normalizedTenant}:${normalizedKey}`;
}

export function formatTagIndexKey(tenantId: string, tag: string): string {
  const normalizedTenant = tenantId.trim();
  const normalizedTag = tag.trim();
  if (!normalizedTenant || normalizedTenant.includes(':')) {
    throw new Error('Invalid tenantId for tag index');
  }
  if (!normalizedTag) {
    throw new Error('Cache tag must be non-empty');
  }
  return `tagidx:${normalizedTenant}:${normalizedTag}`;
}

export class CacheService {
  private readonly fallbackSets = new Map<string, Set<string>>();

  constructor(private readonly adapter: CacheAdapter = new InMemoryCacheAdapter()) {}

  async get<T>(tenantId: string, key: string): Promise<T | null> {
    const namespaced = formatTenantCacheKey(tenantId, key);
    const raw = await this.adapter.get(namespaced);
    if (raw === null) return null;
    return JSON.parse(raw) as T;
  }

  async set(options: CacheSetOptions): Promise<void> {
    const namespaced = formatTenantCacheKey(options.tenantId, options.key);
    const serialized = JSON.stringify(options.value);
    await this.adapter.set(namespaced, serialized, options.ttlSeconds);

    const tags = Array.from(new Set((options.tags ?? []).map((t) => t.trim()).filter(Boolean)));
    for (const tag of tags) {
      const idxKey = formatTagIndexKey(options.tenantId, tag);
      if (this.adapter.sadd) {
        await this.adapter.sadd(idxKey, [namespaced]);
      } else {
        const bucket = this.fallbackSets.get(idxKey) ?? new Set<string>();
        bucket.add(namespaced);
        this.fallbackSets.set(idxKey, bucket);
      }
    }
  }

  async delete(tenantId: string, key: string): Promise<void> {
    const namespaced = formatTenantCacheKey(tenantId, key);
    await this.adapter.del([namespaced]);
  }

  async invalidateTags(tenantId: string, tags: string[]): Promise<number> {
    const uniqueTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
    if (uniqueTags.length === 0) return 0;

    const keysToDelete = new Set<string>();
    const indexKeys: string[] = [];

    for (const tag of uniqueTags) {
      const idxKey = formatTagIndexKey(tenantId, tag);
      indexKeys.push(idxKey);

      const members = this.adapter.smembers
        ? await this.adapter.smembers(idxKey)
        : Array.from(this.fallbackSets.get(idxKey) ?? []);

      for (const member of members) {
        keysToDelete.add(member);
      }
      this.fallbackSets.delete(idxKey);
    }

    const batch = [...Array.from(keysToDelete), ...indexKeys];
    if (batch.length > 0) {
      await this.adapter.del(batch);
    }

    return keysToDelete.size;
  }
}
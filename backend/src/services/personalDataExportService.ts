import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Queue } from 'bullmq';
import { pool } from '../config/database.js';
import {
  PERSONAL_DATA_EXPORT_QUEUE_NAME,
  personalDataExportQueueConfig,
  redisConnection,
} from '../config/queue.js';

export const PERSONAL_DATA_EXPORT_TTL_MS = 24 * 60 * 60 * 1000;
export const PERSONAL_DATA_EXPORT_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let exportQueue: Queue | null = null;

function getExportQueue(): Queue {
  exportQueue ??= new Queue(PERSONAL_DATA_EXPORT_QUEUE_NAME, {
    connection: redisConnection,
    defaultJobOptions: personalDataExportQueueConfig,
  });
  return exportQueue;
}

export async function closePersonalDataExportQueue(): Promise<void> {
  if (!exportQueue) return;
  await exportQueue.close();
  exportQueue = null;
}

type ExportAccessEvent =
  | 'requested'
  | 'status_access'
  | 'status_denied'
  | 'download_access'
  | 'download_denied'
  | 'expired'
  | 'completed'
  | 'failed';

type ExportData = {
  exportedAt: string;
  profile: Record<string, unknown> | null;
  socialIdentities: Record<string, unknown>[];
  notifications: Record<string, unknown>[];
};

export function buildPersonalDataArchive(data: ExportData): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(data), 'utf8'));
}

async function logExportAccess(
  actorUserId: number,
  exportId: string | null,
  event: ExportAccessEvent,
  succeeded: boolean,
  requestId?: string,
  client = pool
): Promise<void> {
  await client.query(
    `INSERT INTO personal_data_export_access_logs
       (actor_user_id, export_id, event, succeeded, request_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [actorUserId, exportId, event, succeeded, requestId ?? null]
  );
}

export const personalDataExportService = {
  async requestExport(userId: number, requestId?: string) {
    const exportId = randomUUID();
    const expiresAt = new Date(Date.now() + PERSONAL_DATA_EXPORT_TTL_MS);
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO personal_data_exports (id, user_id, status, expires_at)
         VALUES ($1, $2, 'queued', $3)`,
        [exportId, userId, expiresAt]
      );
      await logExportAccess(userId, exportId, 'requested', true, requestId, client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    try {
      await getExportQueue().add('generate', { exportId }, { jobId: exportId });
    } catch (error) {
      await pool.query(
        `UPDATE personal_data_exports SET status = 'failed', updated_at = NOW()
         WHERE id = $1 AND status = 'queued'`,
        [exportId]
      );
      await logExportAccess(userId, exportId, 'failed', false, requestId);
      throw error;
    }

    return { exportId, status: 'queued' as const, expiresAt: expiresAt.toISOString() };
  },

  async getStatus(exportId: string, userId: number, requestId?: string) {
    const validId = UUID_PATTERN.test(exportId) ? exportId : null;
    if (!validId) {
      await logExportAccess(userId, null, 'status_denied', false, requestId);
      return null;
    }

    const result = await pool.query<{
      user_id: number;
      status: string;
      expires_at: Date;
      created_at: Date;
      completed_at: Date | null;
    }>(
      `SELECT user_id, status, expires_at, created_at, completed_at
       FROM personal_data_exports WHERE id = $1`,
      [validId]
    );
    const record = result.rows[0];
    if (!record || record.user_id !== userId) {
      await logExportAccess(userId, validId, 'status_denied', false, requestId);
      return null;
    }

    if (new Date(record.expires_at).getTime() <= Date.now()) {
      await pool.query(
        `UPDATE personal_data_exports SET status = 'expired', archive_data = NULL, updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [validId, userId]
      );
      await logExportAccess(userId, validId, 'expired', false, requestId);
      return { status: 'expired', expiresAt: new Date(record.expires_at).toISOString() };
    }

    await logExportAccess(userId, validId, 'status_access', true, requestId);
    return {
      status: record.status,
      expiresAt: new Date(record.expires_at).toISOString(),
      createdAt: new Date(record.created_at).toISOString(),
      completedAt: record.completed_at ? new Date(record.completed_at).toISOString() : null,
    };
  },

  async getDownload(exportId: string, userId: number, requestId?: string) {
    const validId = UUID_PATTERN.test(exportId) ? exportId : null;
    if (!validId) {
      await logExportAccess(userId, null, 'download_denied', false, requestId);
      return { status: 'not_found' as const };
    }

    const result = await pool.query<{
      user_id: number;
      status: string;
      expires_at: Date;
      archive_data: Buffer | null;
    }>(
      `SELECT user_id, status, expires_at, archive_data
       FROM personal_data_exports WHERE id = $1`,
      [validId]
    );
    const record = result.rows[0];
    if (!record || record.user_id !== userId) {
      await logExportAccess(userId, validId, 'download_denied', false, requestId);
      return { status: 'not_found' as const };
    }

    if (new Date(record.expires_at).getTime() <= Date.now()) {
      await pool.query(
        `UPDATE personal_data_exports SET status = 'expired', archive_data = NULL, updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [validId, userId]
      );
      await logExportAccess(userId, validId, 'expired', false, requestId);
      return { status: 'expired' as const };
    }

    if (record.status !== 'completed' || !record.archive_data) {
      await logExportAccess(userId, validId, 'download_denied', false, requestId);
      return { status: 'not_ready' as const, jobStatus: record.status };
    }

    await logExportAccess(userId, validId, 'download_access', true, requestId);
    return { status: 'ready' as const, archive: record.archive_data };
  },

  async generateArchive(exportId: string, attemptsMade: number, maxAttempts: number): Promise<void> {
    const start = await pool.query<{ user_id: number }>(
      `UPDATE personal_data_exports
       SET status = 'processing', updated_at = NOW()
       WHERE id = $1 AND expires_at > NOW() AND status IN ('queued', 'processing', 'failed')
       RETURNING user_id`,
      [exportId]
    );
    const userId = start.rows[0]?.user_id;
    if (userId === undefined) return;

    try {
      // Explicit column allowlist excludes password hashes, refresh tokens, 2FA secrets,
      // and recovery codes. Organization payroll records are deliberately not inferred
      // to belong to an individual user.
      const [profileResult, identityResult, notificationResult] = await Promise.all([
        pool.query(
          `SELECT id, email, name, role, wallet_address, organization_id, created_at, updated_at
           FROM users WHERE id = $1`,
          [userId]
        ),
        pool.query(
          `SELECT provider, provider_id, created_at
           FROM social_identities WHERE user_id = $1 ORDER BY created_at ASC`,
          [userId]
        ),
        pool.query(
          `SELECT id, type, title, message, payload, read, read_at, created_at, updated_at
           FROM in_app_notifications WHERE user_id = $1 ORDER BY created_at ASC`,
          [userId]
        ),
      ]);

      const archive = buildPersonalDataArchive({
        exportedAt: new Date().toISOString(),
        profile: profileResult.rows[0] ?? null,
        socialIdentities: identityResult.rows,
        notifications: notificationResult.rows,
      });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const saved = await client.query(
          `UPDATE personal_data_exports
           SET status = 'completed', archive_data = $2, completed_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND user_id = $3 AND expires_at > NOW()
           RETURNING id`,
          [exportId, archive, userId]
        );
        if (saved.rowCount) {
          await logExportAccess(userId, exportId, 'completed', true, undefined, client);
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      if (attemptsMade + 1 >= maxAttempts) {
        await pool.query(
          `UPDATE personal_data_exports SET status = 'failed', updated_at = NOW()
           WHERE id = $1 AND status = 'processing'`,
          [exportId]
        );
        await logExportAccess(userId, exportId, 'failed', false);
      }
      throw error;
    }
  },

  async deleteExpiredArchives(): Promise<number> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const expired = await client.query<{ id: string; user_id: number }>(
        `SELECT id, user_id FROM personal_data_exports WHERE expires_at <= NOW() FOR UPDATE`
      );
      for (const record of expired.rows) {
        await logExportAccess(record.user_id, record.id, 'expired', true, undefined, client);
      }
      if (expired.rows.length) {
        await client.query(`DELETE FROM personal_data_exports WHERE expires_at <= NOW()`);
      }
      await client.query('COMMIT');
      return expired.rows.length;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  },
};

export async function schedulePersonalDataExportCleanup(): Promise<void> {
  await getExportQueue().upsertJobScheduler(
    'personal-data-export-expiry-cleanup',
    { every: PERSONAL_DATA_EXPORT_CLEANUP_INTERVAL_MS },
    { name: 'cleanup-expired', data: {} }
  );
}

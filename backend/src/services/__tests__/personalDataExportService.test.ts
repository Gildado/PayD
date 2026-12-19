import { gunzipSync } from 'node:zlib';

jest.mock('../../config/database.js', () => ({
  pool: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

import { pool } from '../../config/database.js';
import {
  buildPersonalDataArchive,
  personalDataExportService,
} from '../personalDataExportService.js';

const mockedPool = pool as unknown as {
  query: jest.Mock;
  connect: jest.Mock;
};

function makeClient() {
  return {
    query: jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
    release: jest.fn(),
  };
}

describe('personal data export archive', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates a gzip-compressed JSON archive', () => {
    const source = {
      exportedAt: '2026-12-19T00:00:00.000Z',
      profile: { id: 8, email: 'user@example.test' },
      socialIdentities: [],
      notifications: [],
    };

    expect(JSON.parse(gunzipSync(buildPersonalDataArchive(source)).toString('utf8'))).toEqual(source);
  });

  it('loads only records linked to the persisted requesting user and excludes auth secrets', async () => {
    const client = makeClient();
    mockedPool.connect.mockResolvedValue(client);
    mockedPool.query.mockImplementation(async (sql: string, values: unknown[] = []) => {
      if (sql.includes("SET status = 'processing'")) return { rows: [{ user_id: 23 }], rowCount: 1 };
      if (sql.includes('FROM users WHERE id = $1')) {
        expect(values).toEqual([23]);
        expect(sql).not.toMatch(/password_hash|refresh_token|totp_secret|recovery_codes/i);
        return { rows: [{ id: 23, email: 'user@example.test', name: 'User' }], rowCount: 1 };
      }
      if (sql.includes('FROM social_identities WHERE user_id = $1')) {
        expect(values).toEqual([23]);
        return { rows: [{ provider: 'google', provider_id: 'subject-1' }], rowCount: 1 };
      }
      if (sql.includes('FROM in_app_notifications WHERE user_id = $1')) {
        expect(values).toEqual([23]);
        return { rows: [{ id: 'notice-1', title: 'Hello' }], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    });
    client.query.mockImplementation(async (sql: string, values: unknown[] = []) => {
      if (sql.includes("SET status = 'completed'")) {
        expect(values[0]).toBe('export-1');
        expect(values[2]).toBe(23);
        expect(Buffer.isBuffer(values[1])).toBe(true);
        return { rows: [{ id: 'export-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });

    await personalDataExportService.generateArchive('export-1', 0, 3);

    expect(mockedPool.query).toHaveBeenCalledTimes(4);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('personal_data_export_access_logs'),
      [23, 'export-1', 'completed', true, null]
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('denies another user access and records the denial', async () => {
    const exportId = 'c0a80123-4567-489a-8abc-123456789abc';
    mockedPool.query
      .mockResolvedValueOnce({
        rows: [{ user_id: 99, status: 'completed', expires_at: new Date(Date.now() + 60_000), archive_data: Buffer.from('private') }],
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const result = await personalDataExportService.getDownload(exportId, 23, 'req-1');

    expect(result).toEqual({ status: 'not_found' });
    expect(mockedPool.query.mock.calls[1]).toEqual([
      expect.stringContaining('personal_data_export_access_logs'),
      [23, exportId, 'download_denied', false, 'req-1'],
    ]);
  });

  it('denies expired archives and clears their stored bytes', async () => {
    const exportId = 'c0a80123-4567-489a-8abc-123456789abc';
    mockedPool.query
      .mockResolvedValueOnce({
        rows: [{ user_id: 23, status: 'completed', expires_at: new Date(Date.now() - 60_000), archive_data: Buffer.from('private') }],
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });

    const result = await personalDataExportService.getDownload(exportId, 23);

    expect(result).toEqual({ status: 'expired' });
    expect(mockedPool.query.mock.calls[1]).toEqual([
      expect.stringContaining("SET status = 'expired', archive_data = NULL"),
      [exportId, 23],
    ]);
    expect(mockedPool.query.mock.calls[2][1]).toEqual([23, exportId, 'expired', false, null]);
  });

  it('deletes expired archive rows while preserving expiry audit events', async () => {
    const client = makeClient();
    client.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id, user_id')) {
        return { rows: [{ id: 'expired-id', user_id: 23 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    mockedPool.connect.mockResolvedValue(client);

    await expect(personalDataExportService.deleteExpiredArchives()).resolves.toBe(1);

    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('personal_data_export_access_logs'),
      [23, 'expired-id', 'expired', true, null]
    );
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM personal_data_exports')
    );
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});

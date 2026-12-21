/**
 * Unit tests for AuditIntegrityService hash-chain verification.
 *
 * Uses a mock pg Pool: the fake database returns rows with the same canonical
 * payload shape the SQL migration computes (to_jsonb(row) - 'hash', with
 * created_at normalised). No live PostgreSQL is required.
 */

import crypto from 'crypto';
import type { Pool } from 'pg';
import {
  AuditIntegrityService,
  AuditChainRow,
  ChainedAuditTable,
  CHAINED_AUDIT_TABLES,
  computeAuditRowHash,
  verifyChainRows,
} from '../auditIntegrityService.js';

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

interface EntryInput {
  [key: string]: unknown;
}

/**
 * Build a valid chain for one organization in one table.
 * Payload mirrors the SQL trigger: all columns except `hash`, including
 * prev_hash.
 */
function makeChain(
  organizationId: number | null,
  entries: EntryInput[],
  table: ChainedAuditTable = 'admin_audit_log'
): AuditChainRow[] {
  let prev: string | null = null;
  const rows: AuditChainRow[] = [];

  entries.forEach((entry, index) => {
    const id = index + 1;
    const payloadObj = {
      id,
      organization_id: organizationId,
      prev_hash: prev,
      created_at: '2026-01-01T00:00:00.000000Z',
      ...entry,
    };
    const payload = JSON.stringify(payloadObj);
    const hash = sha256(payload);
    rows.push({
      id,
      organization_id: organizationId,
      prev_hash: prev,
      hash,
      payload,
    });
    prev = hash;
  });

  return rows;
}

function rowsByTable(
  fixture: Partial<Record<ChainedAuditTable, AuditChainRow[]>>
): Pool {
  const query = jest.fn(async (sql: string) => {
    const match = sql.match(/FROM\s+([a-z_]+)\s+t\b/);
    const table = match?.[1] as ChainedAuditTable | undefined;
    if (!table) return { rows: [] };
    return { rows: fixture[table] ?? [] };
  });
  return { query } as unknown as Pool;
}

const sampleEntries = (orgId: number): EntryInput[] => [
  {
    organization_id: orgId,
    action_type: 'employee_created',
    resource_type: 'employee',
    resource_id: '42',
    metadata: { note: 'first' },
  },
  {
    organization_id: orgId,
    action_type: 'payment_sent',
    resource_type: 'payment',
    resource_id: '99',
    metadata: { note: 'second' },
  },
  {
    organization_id: orgId,
    action_type: 'config_updated',
    resource_type: 'config',
    resource_id: '1',
    metadata: { note: 'third' },
  },
];

describe('AuditIntegrityService', () => {
  describe('verifyOrganization()', () => {
    it('returns valid for an intact chain per table', async () => {
      const rows = makeChain(7, sampleEntries(7));
      const pool = rowsByTable({ admin_audit_log: rows });
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyOrganization(7, ['admin_audit_log']);

      expect(result.valid).toBe(true);
      expect(result.organizationId).toBe(7);
      expect(result.tables).toHaveLength(1);
      expect(result.tables[0]).toMatchObject({
        table: 'admin_audit_log',
        organizationId: 7,
        valid: true,
        rowsChecked: 3,
      });
    });

    it('detects an altered row (hash mismatch)', async () => {
      const rows = makeChain(7, sampleEntries(7));
      // Tamper with row 2's content while leaving the stored hash untouched;
      // the database would now produce a different canonical payload.
      const altered = { ...rows[1]! };
      altered.payload = altered.payload.replace('"note":"second"', '"note":"tampered"');
      const pool = rowsByTable({ admin_audit_log: [rows[0]!, altered, rows[2]!] });
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyOrganization(7, ['admin_audit_log']);

      expect(result.valid).toBe(false);
      expect(result.tables[0]).toMatchObject({
        valid: false,
        mismatch: {
          table: 'admin_audit_log',
          organizationId: 7,
          rowId: '2',
          reason: 'hash_mismatch',
          actual: rows[1]!.hash,
        },
      });
      expect(result.tables[0]!.mismatch!.expected).toBe(
        computeAuditRowHash(altered.payload)
      );
    });

    it('detects a tampered row whose hash was recomputed but next link was not', async () => {
      const rows = makeChain(7, sampleEntries(7));
      const tampered = { ...rows[1]! };
      tampered.payload = tampered.payload.replace('"note":"second"', '"note":"tampered"');
      // Attacker updates the row's own hash to match the new content...
      tampered.hash = sha256(tampered.payload);
      // ...but row 3 still points at the old row-2 hash.
      const pool = rowsByTable({ admin_audit_log: [rows[0]!, tampered, rows[2]!] });
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyOrganization(7, ['admin_audit_log']);

      expect(result.valid).toBe(false);
      expect(result.tables[0]!.mismatch).toMatchObject({
        rowId: '3',
        reason: 'prev_hash_mismatch',
        actual: rows[1]!.hash,
      });
    });

    it('detects a missing hash on an entry', async () => {
      const rows = makeChain(7, sampleEntries(7));
      const broken = { ...rows[0]!, hash: null };
      const pool = rowsByTable({ admin_audit_log: [broken] });
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyOrganization(7, ['admin_audit_log']);

      expect(result.valid).toBe(false);
      expect(result.tables[0]!.mismatch?.reason).toBe('missing_hash');
    });

    it('detects deletion of the first row (broken genesis link)', async () => {
      const rows = makeChain(7, sampleEntries(7));
      // Remove the genesis row; row 2 still has a non-null prev_hash.
      const pool = rowsByTable({ admin_audit_log: rows.slice(1) });
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyOrganization(7, ['admin_audit_log']);

      expect(result.valid).toBe(false);
      expect(result.tables[0]!.mismatch).toMatchObject({
        rowId: '2',
        reason: 'prev_hash_mismatch',
        expected: null,
      });
    });

    it('returns valid with zero rows for an organization with no audit entries', async () => {
      const pool = rowsByTable({});
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyOrganization(7);

      expect(result.valid).toBe(true);
      expect(result.tables).toHaveLength(CHAINED_AUDIT_TABLES.length);
      for (const table of result.tables) {
        expect(table.rowsChecked).toBe(0);
        expect(table.organizationId).toBe(7);
      }
    });
  });

  describe('chain per organization', () => {
    it('keeps independent chains for different organizations', () => {
      const org1 = makeChain(1, sampleEntries(1));
      const org2 = makeChain(2, sampleEntries(2));
      // Both organizations start with a genesis row (prev_hash === null).
      expect(org1[0]!.prev_hash).toBeNull();
      expect(org2[0]!.prev_hash).toBeNull();

      const mixed = [...org1, ...org2].reverse();
      const results = verifyChainRows('admin_audit_log', mixed);

      expect(results).toHaveLength(2);
      expect(results.every((r) => r.valid)).toBe(true);
      expect(results.map((r) => r.organizationId)).toEqual([1, 2]);
    });

    it('does not allow one organization chain to link into another organization', () => {
      const org1 = makeChain(1, sampleEntries(1));
      const org2 = makeChain(2, sampleEntries(2));
      // Forge org 2's genesis row to point at org 1's latest hash.
      const forged = { ...org2[0]!, prev_hash: org1[org1.length - 1]!.hash };

      const results = verifyChainRows('admin_audit_log', [org2[1]!, forged, ...org1]);
      const org2Result = results.find((r) => r.organizationId === 2);

      // The forged genesis payload also no longer matches its stored hash,
      // so integrity fails for org 2 while org 1 stays intact.
      expect(org2Result?.valid).toBe(false);
      expect(results.find((r) => r.organizationId === 1)?.valid).toBe(true);
    });

    it('treats NULL organization_id as its own system chain', () => {
      const system = makeChain(null, sampleEntries(0));
      const org1 = makeChain(1, sampleEntries(1));

      const results = verifyChainRows('audit_logs', [...org1, ...system]);

      expect(results).toHaveLength(2);
      expect(results.find((r) => r.organizationId === null)?.valid).toBe(true);
      expect(results.find((r) => r.organizationId === 1)?.valid).toBe(true);
    });
  });

  describe('verifyAll()', () => {
    it('reports a tampered row in any table', async () => {
      const org1Rows = makeChain(1, sampleEntries(1), 'audit_logs');
      const org2Rows = makeChain(2, sampleEntries(2), 'payroll_audit_logs');
      const tampered = { ...org2Rows[2]! };
      tampered.payload = tampered.payload.replace('"note":"third"', '"note":"tampered"');

      const pool = rowsByTable({
        audit_logs: org1Rows,
        payroll_audit_logs: [org2Rows[0]!, org2Rows[1]!, tampered],
      });
      const service = new AuditIntegrityService(pool);

      const result = await service.verifyAll(['audit_logs', 'payroll_audit_logs']);

      expect(result.valid).toBe(false);
      const payrollOrg2 = result.tables.find(
        (r) => r.table === 'payroll_audit_logs' && r.organizationId === 2
      );
      expect(payrollOrg2?.mismatch).toMatchObject({
        rowId: '3',
        reason: 'hash_mismatch',
      });
      const auditOrg1 = result.tables.find(
        (r) => r.table === 'audit_logs' && r.organizationId === 1
      );
      expect(auditOrg1?.valid).toBe(true);
    });
  });
});

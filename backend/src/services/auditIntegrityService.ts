/**
 * auditIntegrityService
 *
 * Verifies the per-organization SHA-256 hash chains stored on the append-only
 * audit tables (see migration 063).
 *
 * Each row stores:
 *   - hash:      SHA-256 of the canonical row payload (all columns except hash,
 *                with created_at normalised to UTC)
 *   - prev_hash: hash of the previous row in the same table + organization
 *                chain (NULL for the genesis row)
 *
 * Verification recomputes every row's hash from the live row content and
 * checks that each row's prev_hash matches the previous row's hash. Any
 * altered row, deleted row (except a deleted tail), inserted/forged row or
 * reordered row inside a chain is therefore reported.
 *
 * The database returns the canonical payload text `(to_jsonb(t) - 'hash')`
 * (with created_at normalised) so the hash input is byte-for-byte identical to
 * the input used by the BEFORE INSERT trigger in PL/pgSQL.
 */

import crypto from 'crypto';
import { Pool } from 'pg';
import { pool } from '../config/database.js';

export const CHAINED_AUDIT_TABLES = [
  'audit_logs',
  'admin_audit_log',
  'payroll_audit_logs',
  'org_audit_log',
] as const;

export type ChainedAuditTable = (typeof CHAINED_AUDIT_TABLES)[number];

export type ChainMismatchReason =
  | 'missing_hash'
  | 'hash_mismatch'
  | 'prev_hash_mismatch';

export interface AuditChainRow {
  id: string | number;
  organization_id: number | null;
  prev_hash: string | null;
  hash: string | null;
  /** Canonical payload text computed by PostgreSQL from the current row. */
  payload: string;
}

export interface ChainVerificationMismatch {
  table: ChainedAuditTable;
  organizationId: number | null;
  rowId: string;
  reason: ChainMismatchReason;
  expected: string | null;
  actual: string | null;
}

export interface TableVerificationResult {
  table: ChainedAuditTable;
  organizationId: number | null;
  valid: boolean;
  rowsChecked: number;
  mismatch?: ChainVerificationMismatch;
}

export interface OrganizationVerificationResult {
  organizationId: number;
  valid: boolean;
  verifiedAt: string;
  tables: TableVerificationResult[];
}

export interface AllOrganizationsVerificationResult {
  valid: boolean;
  verifiedAt: string;
  tables: TableVerificationResult[];
}

export function isChainedAuditTable(value: string): value is ChainedAuditTable {
  return (CHAINED_AUDIT_TABLES as readonly string[]).includes(value);
}

/**
 * SHA-256 hex digest of a canonical audit row payload. Matches the SQL
 * function audit_chain_payload_hash() in migration 063.
 */
export function computeAuditRowHash(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function compareIds(a: string | number, b: string | number): number {
  const aBig = typeof a === 'bigint' ? a : BigInt(String(a));
  const bBig = typeof b === 'bigint' ? b : BigInt(String(b));
  if (aBig === bBig) return 0;
  return aBig < bBig ? -1 : 1;
}

function normalizeOrgId(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : value;
}

/**
 * Pure chain verification for one organization's rows in a single table.
 * Rows may be supplied in any order; they are sorted by id.
 */
export function verifyOrganizationRows(
  table: ChainedAuditTable,
  organizationId: number | null,
  rows: AuditChainRow[]
): TableVerificationResult {
  const sorted = [...rows].sort((a, b) => compareIds(a.id, b.id));
  let expectedPrevHash: string | null = null;

  for (const row of sorted) {
    const rowId = String(row.id);

    if (row.hash === null || row.hash === undefined || row.hash === '') {
      return {
        table,
        organizationId,
        valid: false,
        rowsChecked: sorted.length,
        mismatch: {
          table,
          organizationId,
          rowId,
          reason: 'missing_hash',
          expected: 'a 64-character SHA-256 hex digest',
          actual: row.hash ?? null,
        },
      };
    }

    const computedHash = computeAuditRowHash(row.payload ?? '');
    if (row.hash !== computedHash) {
      return {
        table,
        organizationId,
        valid: false,
        rowsChecked: sorted.length,
        mismatch: {
          table,
          organizationId,
          rowId,
          reason: 'hash_mismatch',
          expected: computedHash,
          actual: row.hash,
        },
      };
    }

    const actualPrev = row.prev_hash ?? null;
    if (actualPrev !== expectedPrevHash) {
      return {
        table,
        organizationId,
        valid: false,
        rowsChecked: sorted.length,
        mismatch: {
          table,
          organizationId,
          rowId,
          reason: 'prev_hash_mismatch',
          expected: expectedPrevHash,
          actual: actualPrev,
        },
      };
    }

    expectedPrevHash = computedHash;
  }

  return {
    table,
    organizationId,
    valid: true,
    rowsChecked: sorted.length,
  };
}

/**
 * Group arbitrary rows (possibly across organizations) and verify each
 * organization's chain independently.
 */
export function verifyChainRows(
  table: ChainedAuditTable,
  rows: AuditChainRow[]
): TableVerificationResult[] {
  const groups = new Map<string, { organizationId: number | null; rows: AuditChainRow[] }>();

  for (const row of rows) {
    const orgId = normalizeOrgId(row.organization_id);
    const key = orgId === null ? '__global__' : String(orgId);
    const existing = groups.get(key);
    if (existing) {
      existing.rows.push(row);
    } else {
      groups.set(key, { organizationId: orgId, rows: [row] });
    }
  }

  return [...groups.values()]
    .sort((a, b) => {
      if (a.organizationId === b.organizationId) return 0;
      if (a.organizationId === null) return -1;
      if (b.organizationId === null) return 1;
      return a.organizationId - b.organizationId;
    })
    .map((group) => verifyOrganizationRows(table, group.organizationId, group.rows));
}

function payloadExpression(table: ChainedAuditTable): string {
  if (table === 'payroll_audit_logs') {
    // payroll_audit_logs.created_at is TIMESTAMP without time zone.
    return `to_char(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
  }
  return `to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export class AuditIntegrityService {
  constructor(private readonly db: Pool = pool) {}

  private async fetchRows(
    table: ChainedAuditTable,
    organizationId?: number
  ): Promise<AuditChainRow[]> {
    const params: unknown[] = [];
    let where = '';
    if (organizationId !== undefined) {
      params.push(organizationId);
      where = 'WHERE t.organization_id = $1';
    }

    const createdExpr = payloadExpression(table);
    // Table name comes from the CHAINED_AUDIT_TABLES allowlist only.
    const sql = `
      SELECT t.id,
             t.organization_id,
             t.prev_hash,
             t.hash,
             ((to_jsonb(t) - 'hash') ||
               jsonb_build_object('created_at', ${createdExpr}))::text AS payload
      FROM ${table} t
      ${where}
      ORDER BY t.organization_id NULLS FIRST, t.id ASC
    `;

    const result = await this.db.query<AuditChainRow>(sql, params);
    return result.rows;
  }

  /**
   * Verify all chained tables for a single organization.
   */
  async verifyOrganization(
    organizationId: number,
    tables: readonly ChainedAuditTable[] = CHAINED_AUDIT_TABLES
  ): Promise<OrganizationVerificationResult> {
    const safeTables = tables.filter((t) => isChainedAuditTable(t));

    const results = await Promise.all(
      safeTables.map(async (table) => {
        const rows = await this.fetchRows(table, organizationId);
        return verifyOrganizationRows(table, organizationId, rows);
      })
    );

    return {
      organizationId,
      valid: results.every((r) => r.valid),
      verifiedAt: new Date().toISOString(),
      tables: results,
    };
  }

  /**
   * Verify every organization (and the system/NULL chain) across all chained
   * tables. Intended for the CLI / scheduled integrity checks.
   */
  async verifyAll(
    tables: readonly ChainedAuditTable[] = CHAINED_AUDIT_TABLES
  ): Promise<AllOrganizationsVerificationResult> {
    const safeTables = tables.filter((t) => isChainedAuditTable(t));

    const tableResults = await Promise.all(
      safeTables.map(async (table) => {
        const rows = await this.fetchRows(table);
        if (rows.length === 0) {
          return [
            {
              table,
              organizationId: null,
              valid: true,
              rowsChecked: 0,
            } satisfies TableVerificationResult,
          ];
        }
        return verifyChainRows(table, rows);
      })
    );

    const flattened = tableResults.flat();
    return {
      valid: flattened.every((r) => r.valid),
      verifiedAt: new Date().toISOString(),
      tables: flattened,
    };
  }
}

export const auditIntegrityService = new AuditIntegrityService();

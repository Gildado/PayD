#!/usr/bin/env node
/**
 * CLI: verify the per-organization audit-log hash chains.
 *
 * Usage:
 *   npm run audit:verify
 *   npm run audit:verify -- --org 42
 *   npm run audit:verify -- --org 42 --table admin_audit_log
 *   npm run audit:verify -- --json
 *
 * Exit codes:
 *   0  every verified chain is intact
 *   1  at least one chain failed verification (tampering/deletion detected)
 *   2  invalid CLI arguments or database error
 */

import { pool } from '../config/database.js';
import {
  auditIntegrityService,
  CHAINED_AUDIT_TABLES,
  ChainedAuditTable,
  isChainedAuditTable,
} from '../services/auditIntegrityService.js';

interface CliOptions {
  organizationId?: number;
  tables: ChainedAuditTable[];
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    tables: [...CHAINED_AUDIT_TABLES],
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--org' || arg === '--organization-id') {
      const next = argv[++i];
      if (!next || !/^\d+$/.test(next) || Number(next) <= 0) {
        throw new Error(`Invalid organization id for ${arg}`);
      }
      options.organizationId = Number(next);
    } else if (arg.startsWith('--org=')) {
      const value = arg.slice('--org='.length);
      if (!/^\d+$/.test(value) || Number(value) <= 0) {
        throw new Error('Invalid organization id for --org');
      }
      options.organizationId = Number(value);
    } else if (arg === '--table' || arg === '-t') {
      const next = argv[++i];
      if (!next || !isChainedAuditTable(next)) {
        throw new Error(`Unknown table "${next ?? ''}". Allowed: ${CHAINED_AUDIT_TABLES.join(', ')}`);
      }
      options.tables = [next];
    } else if (arg.startsWith('--table=')) {
      const value = arg.slice('--table='.length);
      if (!isChainedAuditTable(value)) {
        throw new Error(`Unknown table "${value}". Allowed: ${CHAINED_AUDIT_TABLES.join(', ')}`);
      }
      options.tables = [value];
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
}

function printHelp(): void {
  console.log(`Usage: npm run audit:verify -- [options]

Options:
  --org, --organization-id <id>  Verify only the given organization
  --table, -t <name>             Verify only one table (${CHAINED_AUDIT_TABLES.join(', ')})
  --json                         Print machine-readable JSON
  --help, -h                     Show this help

A hash chain detects altered/deleted/reordered rows inside the chain. It does
not by itself prove events happened or protect against an attacker who can
rewrite the entire chain. See docs/AUDIT_LOG_INTEGRITY.md for limits.`);
}

async function main(): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[audit:verify] ${(err as Error).message}`);
    return 2;
  }

  if (options.help) {
    printHelp();
    return 0;
  }

  try {
    const result =
      options.organizationId !== undefined
        ? await auditIntegrityService.verifyOrganization(options.organizationId, options.tables)
        : await auditIntegrityService.verifyAll(options.tables);

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`Audit chain verification (${result.verifiedAt})`);
      for (const entry of result.tables) {
        const scope = entry.organizationId === null ? 'system' : `org ${entry.organizationId}`;
        if (entry.valid) {
          console.log(`[OK]   ${scope} / ${entry.table}: ${entry.rowsChecked} row(s) verified`);
        } else {
          const m = entry.mismatch;
          const detail = m
            ? `row ${m.rowId}: ${m.reason} (expected ${m.expected ?? 'NULL'}, got ${m.actual ?? 'NULL'})`
            : 'integrity check failed';
          console.error(`[FAIL] ${scope} / ${entry.table}: ${detail}`);
        }
      }
      console.log(result.valid ? 'Result: VALID' : 'Result: TAMPERING DETECTED');
    }

    return result.valid ? 0 : 1;
  } catch (err) {
    console.error('[audit:verify] Verification failed:', err);
    return 2;
  }
}

main()
  .then(async (code) => {
    try {
      await pool.end();
    } catch {
      // ignore pool shutdown errors
    }
    process.exitCode = code;
  })
  .catch(async (err) => {
    console.error('[audit:verify] Fatal error:', err);
    try {
      await pool.end();
    } catch {
      // ignore
    }
    process.exitCode = 2;
  });

# Audit Log Integrity (Hash Chain)

## Overview

Migration `059_enforce_append_only_audit_logs.sql` blocks `UPDATE`, `DELETE`
and `TRUNCATE` on the append-only audit tables with database triggers. Those
triggers stop ordinary application/database roles from editing history, but a
table owner or superuser can still disable triggers and alter rows silently.

Migration `063_audit_log_hash_chain.sql` adds a **SHA-256 hash chain** to the
organization-scoped append-only audit tables so that such alterations become
detectable:

| Table | Chain scope | Timestamp column |
|-------|-------------|------------------|
| `audit_logs` | per `organization_id` (NULL = system chain) | `TIMESTAMPTZ` |
| `admin_audit_log` | per `organization_id` | `TIMESTAMPTZ` |
| `payroll_audit_logs` | per `organization_id` | `TIMESTAMP` |
| `org_audit_log` | per `organization_id` | `TIMESTAMPTZ` |

Each row stores two new columns:

- `prev_hash` — the `hash` of the previous row in the same table **and**
  organization chain; `NULL` for the first (genesis) row.
- `hash` — SHA-256 of the canonical row content (all columns except `hash`,
  with `created_at` normalised to UTC and its original type preserved).

## How it works

- A `BEFORE INSERT` trigger (`set_audit_chain_hash()`) computes `prev_hash`
  from the latest hashed row for the same `organization_id` in that table and
  computes `hash` over the row payload.
- The trigger takes a transaction-scoped advisory lock per `(table,
  organization)` and assigns the row's serial `id` while holding that lock.
  This prevents two concurrent inserts for the same organization from forking
  the chain or acquiring ids in a different order than the chain links.
- Existing rows are backfilled per organization ordered by `id` during the
  migration (the append-only trigger/rules are temporarily bypassed inside that
  single migration transaction and restored immediately afterwards).
- The chain is **per table and per organization**. A first row for a new
  organization has `prev_hash = NULL` regardless of what other organizations
  have written. For `audit_logs`, rows with `organization_id IS NULL` form a
  separate system chain.

## Verifying

### HTTP endpoint

```http
GET /api/v1/audit-integrity/verify
Authorization: Bearer <EMPLOYER JWT>
```

Optional query parameter `table` (or comma-separated `tables`) narrows the
check to one or more of the chained tables. The organization is always taken
from the authenticated user and enforced by the organization-isolation
middleware.

Response (HTTP 200 even when tampering is found — check `valid` / `data.valid`):

```json
{
  "success": true,
  "valid": false,
  "data": {
    "organizationId": 42,
    "valid": false,
    "verifiedAt": "2026-12-20T12:00:00.000Z",
    "tables": [
      {
        "table": "admin_audit_log",
        "organizationId": 42,
        "valid": false,
        "rowsChecked": 17,
        "mismatch": {
          "table": "admin_audit_log",
          "organizationId": 42,
          "rowId": "9",
          "reason": "hash_mismatch",
          "expected": "<recomputed sha256>",
          "actual": "<stored hash>"
        }
      }
    ]
  }
}
```

Mismatch reasons:

- `hash_mismatch` — the row content no longer hashes to the stored `hash`
  (an entry was altered).
- `prev_hash_mismatch` — the row's `prev_hash` does not match the previous
  row's hash (a row was deleted, inserted, reordered, or its hash was changed
  without updating the next link).
- `missing_hash` — an entry has no stored hash.

### CLI command

From `backend/`:

```bash
npm run audit:verify                      # verify every org and the system chain
npm run audit:verify -- --org 42          # verify one organization
npm run audit:verify -- --org 42 --table admin_audit_log
npm run audit:verify -- --json            # machine-readable output
```

Exit codes: `0` all chains intact, `1` at least one chain failed verification,
`2` invalid arguments or database error.

### Tests

`backend/src/services/__tests__/auditIntegrityService.test.ts` verifies that
hash-chain checking detects an altered row, a row whose own hash was recomputed
but whose next link was not, a missing hash, deleted genesis rows, and that
chains remain independent per organization.

## Limits — what this does not prove

A hash chain is **tamper-evident**, not tamper-proof. Be explicit about these
limitations when relying on it for compliance or incident response:

1. **No external anchor / keyed signature.** Anyone who can write to the
   database (e.g. a superuser or table owner) can disable triggers, alter any
   row, and recompute the `hash` and `prev_hash` values for that row and every
   subsequent row. Without an externally stored/anchored checkpoint (signed
   head hash in WORM storage, a separate trust domain, transparency log, or
   client-held digest), a full-chain rewrite verifies as valid.
2. **Tail truncation is not detected.** Deleting the last N rows (or leaving a
   shorter suffix) cannot be detected from the remaining rows alone; there is
   no row after the tail whose `prev_hash` would break, and there is no
   stored external head hash. Deleting an interior row or the genesis row *is*
   detected. Compare against an externally recorded head hash to cover tail
   deletion.
3. **It proves internal consistency, not event truthfulness.** If the
   application or a privileged actor logs a false/misleading event (or omits
   an event entirely), the chain still verifies. The chain does not prove that
   the represented business action happened, that actor identity was authentic,
   or that all actions were logged.
4. **Pre-migration history is only anchored at migration time.** Existing rows
   are backfilled when migration 063 runs. Any tampering that happened before
   the backfill is baked into the baseline; the chain cannot retrospectively
   prove earlier rows are accurate.
5. **Not all audit tables are chained.** This migration deliberately covers
   the organization-scoped append-only tables listed above. It does **not**
   cover:
   - `transaction_audit_logs` — excluded from migration 059 too because
     `TransactionAuditService.setMetadata()` legitimately rewrites its
     `metadata` column.
   - `clawback_audit_logs` — has no `organization_id` column and is not part
     of the per-organization chain.
   - Other operational/audit-adjacent tables (`auto_refund_log`,
     `account_freeze_logs`, `contract_events`, `migration_rollback_log`, etc.)
     are not hash-chained.
6. **Legitimate foreign-key actions can break a chain.** Migration 059 allows
   parent-table referential actions (`ON DELETE SET NULL` / `CASCADE`) through
   its append-only trigger. A `SET NULL` on a hashed column (for example
   `organization_id`, `actor_id`, `payroll_run_id`, `employee_id`) changes the
   row content and will be reported as `hash_mismatch`; cascading row deletion
   can shorten a chain. Treat these as expected maintenance events, not
   necessarily tampering, and re-anchor/archive the chain if you need a clean
   baseline after such deletions.
7. **Point-in-time, per-table reads.** Verification reads rows with ordinary
   `SELECT`s. A mismatch reported during concurrent parent deletes/FK actions
   may reflect that maintenance. Conversely, a clean result only describes the
   rows read; it is not a signed attestation of the database at a precise
   instant.
8. **Cryptographic assumptions.** The chain uses unkeyed SHA-256. It is not a
   digital signature or non-repudiation mechanism; its collision/preimage
   security is bounded by SHA-256 and the physical security of the database and
   backups.
9. **Organization isolation of the endpoint.** The HTTP endpoint only verifies
   the authenticated user's organization. The system chain
   (`organization_id IS NULL` in `audit_logs`) and all organizations are only
   checked via the CLI/admin database access.

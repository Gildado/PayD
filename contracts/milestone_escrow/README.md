# Milestone Escrow Contract (`milestone_escrow`)

The **Milestone Escrow Contract** provides multi-stage, verifier-gated escrow arrangements for contractor payments, project deliverables, and performance-based compensation on Stellar / Soroban.

---

## Purpose

Projects and freelance contracts often require releasing payments incrementally as specific milestones are completed and verified by an independent third party or manager. The `milestone_escrow` contract:
- Locks total project funds upfront into escrow upon creation.
- Enables designated verifiers to inspect and approve individual milestones.
- Enables beneficiaries (contractors) to claim approved milestone funds atomically.
- Allows senders to cancel active escrows and reclaim remaining unreleased/unapproved funds.
- Features emergency circuit breaker controls and same-ledger replay protection.

---

## Interface

### Public Functions

| Function | Parameters | Return Type | Access Control | Description |
|---|---|---|---|---|
| `name` | `env: Env` | `String` | Public | Returns contract name (`milestone_escrow`). |
| `version` | `env: Env` | `String` | Public | Returns contract version string (SEP-0034). |
| `author` | `env: Env` | `String` | Public | Returns package author metadata. |
| `initialize` | `env: Env, admin: Address` | `Result<(), ContractError>` | Public (Once) | Sets contract admin and initializes escrow counter. |
| `set_admin` | `env: Env, new_admin: Address` | `Result<(), ContractError>` | Admin Auth | Updates contract administrator address. |
| `get_admin` | `env: Env` | `Result<Address, ContractError>` | Public | Returns current admin address. |
| `set_paused` | `env: Env, paused: bool` | `Result<(), ContractError>` | Admin Auth | Engages or disengages emergency circuit breaker. |
| `is_paused` | `env: Env` | `bool` | Public | Returns `true` if contract is currently paused. |
| `bump_ttl` | `env: Env` | `Result<(), ContractError>` | Admin Auth | Extends TTL for persistent administrative storage. |
| `create_escrow` | `e: Env, sender: Address, beneficiary: Address, verifier: Address, token: Address, milestones: Vec<Milestone>` | `Result<u64, ContractError>` | Sender Auth | Escrows total milestone amounts and creates new escrow record. |
| `approve_milestone` | `e: Env, escrow_id: u64, milestone_index: u32` | `Result<(), ContractError>` | Verifier Auth | Marks a specific milestone status as `Approved`. |
| `release_milestone` | `e: Env, escrow_id: u64, milestone_index: u32` | `Result<(), ContractError>` | Beneficiary Auth | Transfers funds for an approved milestone to beneficiary. |
| `release_milestones_batch` | `e: Env, escrow_id: u64, milestone_indices: Vec<u32>` | `Result<(), ContractError>` | Beneficiary Auth | **[Optimized]** Releases multiple approved milestones in a single transaction, reducing resource costs for escrows with many milestones. |
| `cancel_escrow` | `e: Env, escrow_id: u64` | `Result<(), ContractError>` | Sender Auth | Deactivates escrow and refunds unreleased funds to sender. |
| `get_escrow` | `e: Env, escrow_id: u64` | `Result<EscrowRecord, ContractError>` | Public | Reads escrow record by ID. |
| `get_escrow_count` | `env: Env` | `u64` | Public | Reads total count of created escrows. |
| `get_releasable_amount` | `e: Env, escrow_id: u64` | `Result<i128, ContractError>` | Public | Calculates sum of all approved but unreleased milestone amounts. |
| `deployed_version` | `env: Env` | `String` | Public | Returns the version recorded by the latest `mark_upgrade`, or the compiled version if none has been recorded. |
| `upgrade_history` | `env: Env` | `Vec<UpgradeRecord>` | Public | Returns every recorded upgrade, oldest first (admin, previous/new version, ledger sequence, timestamp). |
| `mark_upgrade` | `env: Env, new_version: String` | `Result<(), ContractError>` | Admin Auth | Appends an audit record and emits `ContractUpgradedEvent`. Rejects an unchanged version with `UpgradeVersionUnchanged`. Records the upgrade only; it does not replace the WASM. |

---

## Resource Optimization

### Issue #1588: Optimized Multi-Milestone Claims

For escrows with many milestones, sequential `release_milestone` calls incur high cumulative storage access fees. The `release_milestones_batch` function enables releasing multiple approved milestones in a single transaction:

- **Single Storage Write**: One `Escrow(escrow_id)` persistent storage update instead of N per-milestone updates.
- **Single Token Transfer**: One multi-milestone transfer instead of N sequential transfers.
- **Reduced Ledger Overhead**: Minimizes per-transaction fixed costs for large milestone counts.

**Example Savings**:
- 10 milestones via `release_milestone`: ~10 storage writes + 10 token transfers
- 10 milestones via `release_milestones_batch`: ~1 storage write + 1 token transfer

Clients should batch release operations when applicable to minimize resource consumption and transaction costs.

---

## Storage Layout

State is persisted using Soroban `Persistent` storage keys.

| Key | Storage Domain | Value Type | Description / Key Pattern |
|---|---|---|---|
| `DataKey::Admin` | Persistent | `Address` | Contract administrator address. |
| `DataKey::Escrow(u64)` | Persistent | `EscrowRecord` | Contains sender, beneficiary, verifier, token, milestones, and amounts. |
| `DataKey::EscrowCount` | Persistent | `u64` | Global counter for escrow IDs. |
| `DataKey::LastReleaseLedger(u64)` | Persistent | `u32` | Replay protection ledger tracker for releases. |
| `DataKey::LastCancelLedger(u64)` | Persistent | `u32` | Replay protection ledger tracker for cancellations. |
| `DataKey::LastApproveLedger(u64)` | Persistent | `u32` | Replay protection ledger tracker for approvals. |
| `DataKey::Paused` | Instance | `bool` | Circuit breaker pause flag. |

### TTL Maintenance Strategy
- Administrative and core keys (`Admin`, `EscrowCount`) use `PERSISTENT_TTL_EXTEND_TO` (120,000 ledgers).
- Individual `EscrowRecord` keys are bumped upon every approval, release, or cancellation call.

---

## Security Considerations

1. **Role Separation**:
   - `verifier`: Authorizes milestone approvals (`approve_milestone`). Cannot release funds to themselves or alter beneficiaries.
   - `beneficiary`: Authorizes fund releases (`release_milestone`). Can only release milestones that have been explicitly approved by the verifier.
   - `sender`: Authorizes escrow creation and cancellation (`cancel_escrow`).
2. **Defensive Balance Verification**:
   - `release_milestone` re-derives remaining escrow balance directly from milestone state and contract token balance before transferring funds, eliminating double-spend vectors.
3. **Replay Protection**:
   - Replay protection keys (`LastApproveLedger`, `LastReleaseLedger`, `LastCancelLedger`) prevent executing duplicate operations within the same ledger.
4. **Circuit Breaker (`Paused` state)**:
   - When paused, calls to `create_escrow`, `approve_milestone`, `release_milestone`, and `cancel_escrow` are rejected with `ContractPaused`.
5. **Escrowed-Funds Accounting Invariant**:
   - The contract guarantees that the token balance held at the contract address strictly equals the sum of unresolved liabilities across all active escrows:
     $$\text{contract\_token\_balance} = \sum_{i \in \text{active escrows}} (\text{total\_amount}_i - \text{released\_amount}_i)$$
   - At every lifecycle transition (escrow creation, sequential milestone release, batch release, and sender cancellation), funds are strictly conserved. Completed and cancelled escrows have zero unresolved liability. Validated via property/invariant testing in `test_invariant_escrow_balance_equals_unresolved_liabilities`.
6. **Bounded Milestone Count (`MAX_MILESTONES = 50`)**:
   - `create_escrow` rejects empty milestone lists or lists exceeding `MAX_MILESTONES` (`50`) with `ContractError::InvalidMilestones`, bounding storage and execution costs for `release_milestones_batch` and `cancel_escrow`.

---

## Invariants & Threat Model

### Roles

Sender, beneficiary and verifier are set per escrow. They are not contract-wide roles.

| Role | Held by | Can call | Authorization |
|---|---|---|---|
| **Admin** | `DataKey::Admin` | `set_admin`, `propose_admin_transfer`, `cancel_admin_transfer`, `set_paused`, `bump_ttl`, `migrate` | `admin.require_auth()` |
| **Pending admin** | `DataKey::PendingAdmin` | `accept_admin_transfer`, before expiry | `proposed.require_auth()` |
| **Sender** | `EscrowRecord.sender` | `create_escrow`, `cancel_escrow` | `sender.require_auth()` |
| **Verifier** | `EscrowRecord.verifier` | `approve_milestone` | `verifier.require_auth()` |
| **Beneficiary** | `EscrowRecord.beneficiary` | `release_milestone`, `release_milestones_batch` | `beneficiary.require_auth()` |
| **Anyone** | - | `initialize` (once), all `get_*` views, `is_paused`, `name`, `version`, `author` | None |

The admin cannot approve, release, cancel or redirect an escrow.

### Invariants

Each row names the tests that fail if the invariant is broken. **Untested** means the property comes from reading `src/lib.rs` and no test in this crate covers it. Links point at files, not lines, so search for the test name.

> **Test status:** as of commit `43584c1` this crate's test module does not compile, so `cargo test -p milestone_escrow` runs none of the tests below. `src/test_upgrade.rs` calls `mark_upgrade`, which this contract does not have. With that call removed locally, every test listed here passed except where a row says otherwise. Until that is repaired, treat the links as the intended coverage, not as a passing suite.
>
> [`contracts/rbac_tests.rs`](../rbac_tests.rs) has wrong-caller tests for this contract, but no crate includes that file, so it never runs. It is not counted as coverage here.

| # | Invariant | Enforced by |
|---|---|---|
| M1 | **Conservation of funds.** For each token, the contract's balance equals the sum of `total_amount - released_amount` over its active escrows. | [`test_invariant_escrow_balance_equals_unresolved_liabilities`](src/test.rs), [`test_sequential_release_balances_never_negative`](src/test.rs), [`test_cancel_sender_balance_exact`](src/test.rs) Holds only if every milestone is created as `Pending` and `initialize` runs first (see Known Limitations). |
| M2 | **Fully funded at creation.** `create_escrow` pulls the exact sum of all milestone amounts before it stores the escrow. | [`test_create_escrow_success`](src/test.rs), [`test_invariant_escrow_balance_equals_unresolved_liabilities`](src/test.rs) |
| M3 | **Valid milestones.** An escrow has 1 to 50 milestones, each with an amount above zero, and the total cannot overflow. | [`test_create_escrow_empty_milestones_panics`](src/test.rs), [`test_create_escrow_too_many_milestones_panics`](src/test.rs), [`test_create_escrow_zero_amount_panics`](src/test.rs), [`test_create_escrow_negative_amount_panics`](src/test.rs) Overflow is **untested**. |
| M4 | **One-way milestone status.** After creation a milestone moves only `Pending` -> `Approved` -> `Released`. It is never approved or paid twice. | [`test_approve_already_approved_panics`](src/test.rs), [`test_approve_released_milestone_panics`](src/test.rs), [`test_release_not_approved_panics`](src/test.rs), [`test_release_already_released_panics`](src/test.rs) |
| M5 | **No over-release.** `released_amount` never exceeds `total_amount`. The escrow becomes inactive when they are equal. | [`test_release_all_milestones`](src/test.rs), [`test_final_release_deactivates_escrow_when_released_equals_total`](src/test.rs) |
| M6 | **Batch release is all-or-nothing.** `release_milestones_batch` pays the exact sum of the listed milestones, or nothing if any index is missing, repeated or not approved. | **Untested**: no test calls `release_milestones_batch`. |
| M7 | **Exact refund on cancel.** `cancel_escrow` returns every unreleased milestone, including approved ones, to the sender. Released funds are not touched. | [`test_cancel_partial_release_unreleased_amount_is_exact`](src/test.rs), [`test_cancel_with_approved_milestones_recovers_full_unreleased`](src/test.rs), [`test_cancel_recovery_exact_accounting`](src/test.rs) |
| M8 | **Closed escrows stay closed.** A cancelled or fully released escrow rejects approve, release and cancel with `EscrowInactive`. | [`test_cancel_already_cancelled_panics`](src/test.rs), [`test_cancel_fully_released_panics`](src/test.rs) (cancel only). **Untested** for approve and release. |
| M9 | **Role separation per escrow.** Only the escrow's own verifier approves, its beneficiary releases and its sender cancels. | [`test_tenant_isolation_cross_escrow_approve_rejected`](src/test.rs), [`test_tenant_isolation_cross_escrow_cancel_rejected`](src/test.rs) A wrong-signer release is **untested**. |
| M10 | **Fixed destinations.** Releases always go to `record.beneficiary` and refunds to `record.sender`. No call changes either address. | [`test_release_milestone_success`](src/test.rs), [`test_cancel_escrow_no_releases`](src/test.rs) |
| M11 | **One approval and one release per escrow per ledger.** A second one fails with `LedgerReplayDetected`. | [`test_approve_same_ledger_replay_panics`](src/test.rs), [`test_release_same_ledger_replay_panics`](src/test.rs), [`test_approve_two_milestones_same_ledger_fails`](src/test.rs), [`test_release_two_milestones_same_ledger_fails`](src/test.rs), [`test_approve_across_ledgers_succeeds`](src/test.rs) |
| M12 | **Pause stops all escrow activity.** While paused, create, approve, release and cancel fail with `ContractPaused`. | [`test_create_escrow_when_paused_panics`](src/test.rs), [`test_approve_milestone_when_paused_panics`](src/test.rs), [`test_release_milestone_when_paused_panics`](src/test.rs), [`test_cancel_escrow_when_paused_panics`](src/test.rs) **Untested** for `release_milestones_batch`. |
| M13 | **Single initialization.** `initialize` succeeds once. | [`test_initialize_twice_panics`](src/test.rs) |
| M14 | **Unique escrow IDs.** IDs start at 1, increase by one and are not reused. | [`test_create_multiple_escrows`](src/test.rs), [`test_get_escrow_count`](src/test.rs) Broken if escrows are created before `initialize` (see Known Limitations). |
| M15 | **Expiring admin transfer.** A proposed admin can accept only up to and including `expires_after_ledger` (17,280 ledgers after the proposal). Proposing again restarts the window. | [`test_milestone_accept_expired_admin_transfer_fails`](src/test.rs), [`test_milestone_accept_at_expiry_boundary_passes`](src/test.rs), [`test_milestone_accept_one_after_expiry_boundary_fails`](src/test.rs), [`test_milestone_repropose_resets_expiry`](src/test.rs) |
| M16 | **Forward-only migration.** `migrate` never lowers `StateVersion`, never repeats a version, and never goes past the compiled `STATE_VERSION`. | [`test_migrate_exceeds_compiled_version_panics`](src/test_upgrade.rs) [`test_migrate_advances_then_rejects_downgrade`](src/test_upgrade.rs) is meant to cover the downgrade case, but its first `migrate(1)` fails because `initialize` already stores version 1. |

### Trust Assumptions

- **The verifier is trusted by the beneficiary and the sender.** It alone decides when a milestone is payable, and it cannot be replaced.
- **The beneficiary trusts the sender until funds are released.** The sender can cancel at any time and take back milestones that are already approved. Approval is not a payment guarantee.
- **The admin is trusted for liveness.** It can pause the contract, which blocks releases and refunds for every escrow, but it cannot move funds.
- **The three parties are assumed to be different addresses.** The contract does not check this.
- **The token is a standard SEP-41 token.** Balances are pooled per token, so a fee-on-transfer token would make one escrow draw on another's funds.

### Threats Considered

| Threat | Mitigation | Remaining risk |
|---|---|---|
| Beneficiary takes unapproved funds | M4, M9 | The sender can create milestones that are already `Approved` |
| A milestone is paid twice | M4, M5, M11. Status is stored before the transfer | None known |
| One escrow drains another through the shared balance | M1, M5 | Non-standard tokens |
| Verifier redirects a payout | M10 | None known. The verifier can refuse to approve |
| Sender cancels just before a release | None | Release as soon as a milestone is approved |
| Third party calls `initialize` first and becomes admin | None | Deploy and initialize in one transaction, then check `get_admin` |

### Known Limitations

- **`create_escrow` keeps the milestone status the caller sends.** A milestone created as `Approved` can be released without the verifier. One created as `Released` is paid for by the sender but is never released or refunded, so its amount is stuck in the contract. Clients must send `Pending` for every milestone.
- **`create_escrow` works before `initialize`, and `initialize` resets `EscrowCount` to 0.** The next escrow then overwrites escrow 1 and its funds are stuck. Initialize before accepting escrows.
- **No deadline and no dispute process.** If the verifier disappears, the only way out is for the sender to cancel. If the sender disappears too, unapproved funds stay locked.
- **`cancel_escrow` pays what it can.** If the contract holds less than the amount owed, the sender gets the smaller balance, while `EscrowCancelledEvent.recovered_amount` still reports the full amount.
- **One approval per escrow per ledger.** There is no batch approval, so approving 50 milestones takes at least 50 ledgers.
- **`set_admin` does not clear a pending proposal.** If the old admin proposed A and then called `set_admin(B)`, A can still call `accept_admin_transfer` before the proposal expires and take the role from B. Call `cancel_admin_transfer` first.
- **No on-chain upgrade.** The contract never calls `update_current_contract_wasm`, so its code is fixed once deployed. There is no `mark_upgrade` either.

---

## Usage Examples

### Creating a Milestone Escrow (`Soroban CLI`)

```bash
soroban contract invoke \
  --id <MILESTONE_CONTRACT_ID> \
  --source SENDER_SECRET_KEY \
  -- \
  create_escrow \
  --sender <SENDER_ADDRESS> \
  --beneficiary <BENEFICIARY_ADDRESS> \
  --verifier <VERIFIER_ADDRESS> \
  --token <SAC_TOKEN_ADDRESS> \
  --milestones '[{"description":"Phase 1","amount":50000000,"status":{"pending":[]}},{"description":"Phase 2","amount":50000000,"status":{"pending":[]}}]'
```

### Approving & Releasing a Milestone

```bash
# Step 1: Verifier approves Milestone 0
soroban contract invoke \
  --id <MILESTONE_CONTRACT_ID> \
  --source VERIFIER_SECRET_KEY \
  -- \
  approve_milestone \
  --escrow_id 1 \
  --milestone_index 0

# Step 2: Beneficiary claims funds for Milestone 0
soroban contract invoke \
  --id <MILESTONE_CONTRACT_ID> \
  --source BENEFICIARY_SECRET_KEY \
  -- \
  release_milestone \
  --escrow_id 1 \
  --milestone_index 0
```

---

## Cross-References

- **`vesting_escrow`**: Provides time-based vesting, whereas `milestone_escrow` provides performance-based verification.
- **`bulk_payment`**: Can trigger batch escrow creation for project teams.
- **`orgusd`**: Supported as escrow token asset.

## Timestamp-Manipulation Review (Issue #1615)

`created_at` is recorded via `e.ledger().timestamp()` at escrow creation for informational/audit purposes only. Milestone release is triggered by verification calls, not by comparing timestamps, so this contract is not exposed to the validator-timestamp regression risk addressed in `vesting_escrow`. No code changes required here.

## Fee-on-Transfer Token Behaviour (Issue #2082)

`create_escrow` transfers `total_amount` into the contract and records that nominal sum without measuring the actual balance received. Fee-on-transfer tokens are **not supported**: a fee deducted on deposit leaves the contract underfunded for subsequent `release_milestone`, `release_milestones_batch`, or `cancel_escrow` payouts.

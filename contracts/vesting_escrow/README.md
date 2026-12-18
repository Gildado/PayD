# Vesting Escrow Contract (`vesting_escrow`)

The **Vesting Escrow Contract** manages time-based token grants, linear vesting schedules with cliffs, full and partial clawbacks, schedule extensions, beneficiary transfers, version upgrades, and emergency pause controls for employee compensation on Stellar / Soroban.

---

## Purpose

Token vesting ensures employee and founder incentives remain aligned with long-term organization goals:
- **Linear Vesting with Cliff**: Tokens remain locked until `start_time + cliff_seconds`, after which they vest continuously until `start_time + duration_seconds`.
- **Clawback Controls**: Enables clawback admins to terminate grants early or execute partial clawbacks without canceling remaining vesting.
- **Beneficiary Transfer**: Allows migrating grant entitlement if an employee updates their wallet address.
- **Circuit Breaker**: Enables governance admins to pause claims and clawbacks during contract upgrades or security incidents.

---

## Roles & Permissions

| Role | Held by | Can call | Authorization |
|---|---|---|---|
| **Funder** | `funder` argument of `initialize` (not stored) | `initialize` (once) | `funder.require_auth()` |
| **Beneficiary** | `VestingConfig.beneficiary` | `claim`, `initiate_beneficiary_transfer`, `cancel_beneficiary_transfer` | `beneficiary.require_auth()` |
| **Pending beneficiary** | `DataKey::PendingBeneficiaryTransfer` | `accept_beneficiary_transfer` | `pending.require_auth()` |
| **Clawback admin** | `VestingConfig.clawback_admin` (fixed at `initialize`) | `clawback`, `partial_clawback`, `extend_vesting`, `transfer_beneficiary` | `clawback_admin.require_auth()` |
| **Governance admin** | `DataKey::Admin` | `set_admin`, `propose_admin_transfer`, `cancel_admin_transfer`, `set_paused`, `mark_upgrade`, `migrate`, `bump_ttl`, `initiate_beneficiary_transfer` | `admin.require_auth()` |
| **Pending admin** | `DataKey::PendingAdmin` | `accept_admin_transfer`, before expiry | `proposed.require_auth()` |
| **Anyone** | - | All `get_*` views, `preview_vested_amount`, `is_paused`, `name`, `version`, `author` | None |

---

## Interface

### Public Functions

| Function | Parameters | Return Type | Access Control | Description |
|---|---|---|---|---|
| `name` | `env: Env` | `String` | Public | Returns contract name (`vesting_escrow`). |
| `version` | `env: Env` | `String` | Public | Returns contract version string (SEP-0034). |
| `author` | `env: Env` | `String` | Public | Returns package author metadata. |
| `initialize` | `e: Env, funder: Address, beneficiary: Address, token: Address, start_time: u64, cliff_seconds: u64, duration_seconds: u64, amount: i128, clawback_admin: Address, admin: Address` | `Result<(), ContractError>` | Funder Auth (Once) | Escrows `amount` from funder and configures schedule. |
| `set_admin` | `env: Env, new_admin: Address` | `Result<(), ContractError>` | Admin Auth | Updates governance administrator. |
| `get_admin` | `env: Env` | `Result<Address, ContractError>` | Public | Reads active governance admin address. |
| `set_paused` | `env: Env, paused: bool` | `Result<(), ContractError>` | Admin Auth | Engages or disengages emergency circuit breaker. |
| `is_paused` | `env: Env` | `bool` | Public | Returns `true` if contract is paused. |
| `get_version` | `env: Env` | `u32` | Public | Reads contract version for upgrade tracking. |
| `mark_upgrade` | `env: Env, new_version: u32` | `Result<(), ContractError>` | Admin Auth | Emits upgrade event and increments contract version. |
| `claim` | `e: Env` | `Result<(), ContractError>` | Beneficiary Auth | Transfers all currently vested and unclaimed tokens to beneficiary. |
| `clawback` | `e: Env` | `Result<(), ContractError>` | Clawback Admin Auth | Terminates grant; returns unvested tokens to clawback admin while leaving vested tokens for beneficiary. |
| `partial_clawback` | `env: Env, amount: i128` | `Result<(), ContractError>` | Clawback Admin Auth | Reclaims `amount` without terminating the schedule. Can include vested but unclaimed tokens. |
| `extend_vesting` | `env: Env, additional_seconds: u64` | `Result<(), ContractError>` | Clawback Admin Auth | Prolongs vesting schedule duration. |
| `get_vested_amount` | `e: Env` | `i128` | Public | Returns total amount vested at current timestamp. |
| `get_claimable_amount` | `e: Env` | `i128` | Public | Returns vested amount minus already claimed amount. |
| `get_config` | `e: Env` | `VestingConfig` | Public | Reads complete vesting configuration struct. |
| `get_locked_amount` | `e: Env` | `i128` | Public | Returns remaining escrowed tokens held by contract. |
| `preview_vested_amount` | `e: Env, timestamp: u64` | `i128` | Public | Calculates vested amount at an arbitrary timestamp. |
| `get_vesting_progress_bps` | `e: Env` | `u32` | Public | Returns vesting progress in basis points (10,000 = 100%). |
| `get_vesting_snapshot` | `e: Env` | `VestingSnapshot` | Public | Reads compact state snapshot (timestamps, vested, claimable, locked). |
| `transfer_beneficiary` | `e: Env, new_beneficiary: Address` | `Result<(), ContractError>` | Clawback Admin Auth | Replaces beneficiary address for active grant. |
| `bump_ttl` | `e: Env` | `Result<(), ContractError>` | Admin Auth | Extends TTL for persistent storage keys. |
| `get_last_claim_ledger` | `e: Env` | `u32` | Public | Reads ledger sequence of last claim. |
| `get_last_clawback_ledger` | `e: Env` | `u32` | Public | Reads ledger sequence of last clawback. |

---

## Storage Layout

State is maintained in `Persistent` and `Instance` storage domains.

| Key | Storage Domain | Value Type | Description / Key Pattern |
|---|---|---|---|
| `DataKey::Config` | Persistent | `VestingConfig` | Schedule parameters, claimed total, beneficiary, clawback admin. |
| `DataKey::Admin` | Persistent | `Address` | Governance administrator address. |
| `DataKey::LastClaimLedger` | Persistent | `u32` | Last ledger sequence in which a claim was processed. |
| `DataKey::LastClawbackLedger` | Persistent | `u32` | Last ledger sequence in which a clawback was processed. |
| `DataKey::Paused` | Instance | `bool` | Emergency circuit breaker state flag. |
| `DataKey::Version` | Persistent | `u32` | Contract version number. |

---

## Replay-Attack Protection (Issue #1600)

The contract prevents same-ledger replay attacks through a ledger sequence check:

### Protection Mechanism
- A `LastClaimLedger` and `LastClawbackLedger` key stores the sequence number of the most recent `claim()` or `clawback()` call.
- Each `claim()`, `clawback()`, or `partial_clawback()` call checks: `if last_ledger == current_ledger { return LedgerReplayDetected }`.
- If the check passes, the storage key is updated to the current ledger sequence.

### Attack Scenario Prevented
An attacker cannot submit a claim twice in the same Stellar ledger to receive tokens twice. The second attempt fails with `LedgerReplayDetected`.

### Cross-Ledger Safety
Operations in different ledgers (e.g., ledger 100 and 101) proceed normally. Only same-ledger duplicates are rejected.

### Test Coverage
The contract includes comprehensive replay-attack tests:
- **Same-Ledger Claim Replay**: Verifies that duplicate claims in a single ledger are rejected.
- **Cross-Ledger Operations**: Confirms that claims in successive ledgers are allowed.
- **Same-Ledger Clawback Replay**: Ensures clawback operations cannot be replayed within a ledger.
- **Partial Clawback Replay**: Tests that partial clawback operations are also replay-protected.
- **Realistic Ledger Sequences**: Tests with Stellar mainnet-realistic sequence numbers (50M+).

---

## Timestamp Manipulation Resistance (Issue #1615)

The vesting schedule relies on `e.ledger().timestamp()` for cliff and linear-vesting calculations. Stellar consensus enforces a monotonically increasing ledger close time across the network, but this contract adds a defense-in-depth check rather than trusting that guarantee unconditionally.

### Protection Mechanism
- A `LastObservedTimestamp` key stores the highest ledger timestamp seen by any fund-moving call (`claim()`, `clawback()`).
- Before computing a vested amount for either call, `require_monotonic_timestamp` compares the current `e.ledger().timestamp()` against the stored value and returns `TimestampRegression` if it has moved backward.
- On success, the stored value is advanced to the new timestamp (only ever forward).

### Anomaly Scenario Prevented
If a manipulated or anomalous ledger timestamp were ever observed moving backward relative to a prior fund-moving call, the contract now rejects the call outright instead of silently recomputing a smaller (or otherwise incorrect) vested amount from it. This check is independent of, and in addition to, the existing `LedgerReplayDetected` same-ledger check (Issue #1600), which only guards duplicate calls within a single ledger sequence and does not by itself detect a backward-moving timestamp across different ledgers.

### Scope
- `preview_vested_amount` and `get_vesting_snapshot` are read-only views and are intentionally left unguarded: they cannot move funds, and `preview_vested_amount` is designed to accept an arbitrary timestamp for forward-looking previews.
- `partial_clawback` and `extend_vesting` do not read `e.ledger().timestamp()` for their accounting and are unaffected.

### Test Coverage
- **claim_rejects_timestamp_regression**: A legitimate claim succeeds; a subsequent claim at an anomalous backward timestamp is rejected with `TimestampRegression`; a further claim at a timestamp forward of the last observed value succeeds again.
- **clawback_rejects_timestamp_regression**: A clawback attempted after a backward-moving timestamp is rejected the same way, and the grant remains active.
## Race-Condition Test Coverage (Issue #1616)

Added tests specifically targeting concurrent (same-ledger) withdrawal
attempts against a vesting grant, to rule out double-payout risk ahead of
mainnet:

- **Concurrent Claim Race**: Two claim attempts racing for the same ledger
  transfer tokens exactly once; the losing attempt moves zero tokens.
- **Claim vs. Clawback Race**: A beneficiary claim and an admin clawback
  racing in the same ledger use independent replay guards, so both may
  execute -- verified that the total paid out still equals the original
  grant (no funds duplicated or lost).
- **Repeated Per-Ledger Races**: Simulates a claim race at every ledger
  across a multi-step vesting schedule, confirming cumulative claims track
  the vested amount exactly and never exceed the total grant.

See `contracts/vesting_escrow/src/test_race_conditions.rs`.

---
## Test Coverage for Edge Cases (Issue #1595)

The contract includes comprehensive edge-case tests to verify correct behavior under boundary conditions:

- **Zero-Cliff Immediate Vesting**: Verifies that with `cliff_seconds = 0`, tokens begin vesting immediately after `start_time` (0 at start, > 0 at start+1).
- **One-Second Cliff**: Tests the minimum non-zero cliff duration to ensure correct linear vesting fraction.
- **Same-Second Cliff and Duration** (`cliff_seconds == duration_seconds`): Confirms that the entire grant vests at a single instant when cliff equals total duration.
- **Minimal Duration**: Tests grants with `duration_seconds = 1` to ensure proper vesting calculation under extreme compression.
- **Boundary Timestamp**: Validates vesting calculations with very large `start_time` values (e.g., `u64::MAX / 2`) to ensure no overflow or precision loss.

These tests ensure robustness before mainnet deployment where financial correctness is critical.

---

## Security Considerations

1. **Vesting Floor Invariants**:
   - `clawback` sets `total_amount = max(vested, claimed_amount)` to ensure that tokens already vested prior to clawback remain available for the beneficiary to claim.
2. **Partial Clawback Constraints**:
   - `partial_clawback` enforces `new_total >= claimed_amount` (`ClawbackBelowClaimed`), preventing total grant reduction below already disbursed funds.
3. **Replay Protection**:
   - `require_unique_ledger` checks `LastClaimLedger` and `LastClawbackLedger` to prevent duplicate claims/clawbacks in the same ledger sequence.
4. **Circuit Breaker (`Paused` state)**:
   - When paused, `claim`, `clawback`, and `partial_clawback` calls return `ContractPaused`.
5. **Escrowed-Funds Accounting Invariant**:
   - The contract guarantees that the token balance held at the contract address strictly equals the unresolved liabilities of the grant across every lifecycle event:
     $$\text{contract\_token\_balance} = \text{config.total\_amount} - \text{config.claimed\_amount}$$
   - This invariant strictly holds under all execution sequences: during the pre-cliff window, throughout progressive linear claims, across partial clawbacks (with `LastClawbackLedger` replay protection), upon full clawback execution (where unvested tokens return to admin and unreleased-vested tokens remain available for the beneficiary), and upon final resolution where the contract balance reaches exactly 0. Validated via `test_invariant_vesting_balance_equals_unresolved_liabilities`.

---

## Invariants & Threat Model

Roles are listed under [Roles & Permissions](#roles--permissions).

### Invariants

Each row names the tests that fail if the invariant is broken. **Untested** means the property comes from reading `src/lib.rs` and no test in this crate covers it. Links point at files, not lines, so search for the test name.

> **Test status:** as of commit `43584c1` this crate's test module does not compile, so `cargo test -p vesting_escrow` runs none of the tests below. `src/test.rs` has an unclosed function left by a merge, and `src/test_upgrade.rs` and `src/test_escrow_logic.rs` call methods that do not exist. With those errors fixed locally, every test listed here passed except where a row says otherwise. Until that is repaired, treat the links as the intended coverage, not as a passing suite.
>
> [`contracts/rbac_tests.rs`](../rbac_tests.rs) has wrong-caller tests for this contract, but no crate includes that file, so it never runs. It is not counted as coverage here.

| # | Invariant | Enforced by |
|---|---|---|
| V1 | **Conservation of funds.** The contract's token balance equals `total_amount - claimed_amount` after every operation, so payouts plus clawbacks plus the remaining balance equal the original grant. | [`test_invariant_vesting_balance_equals_unresolved_liabilities`](src/test.rs), [`test_total_supply_conservation`](src/test_escrow_logic.rs), [`property_claiming_preserves_supply_and_locks_only_unclaimed_tokens`](src/test_escrow_logic.rs), [`property_partial_clawback_maintains_supply_conservation`](src/test_escrow_logic.rs), [`claim_and_clawback_race_in_same_ledger_conserve_total_funds`](src/test_race_conditions.rs), [`prop_locked_plus_claimed_equals_total`](src/test_fuzz.rs) |
| V2 | **No over-claim.** `claimed_amount` never exceeds `total_amount`, and one `claim` pays exactly the vested amount minus what was already claimed. | [`prop_claimed_never_exceeds_vested`](src/test_fuzz.rs), [`prop_claimable_plus_claimed_equals_vested`](src/test_fuzz.rs), [`prop_total_claimable_never_exceeds_total`](src/test.rs), [`repeated_per_ledger_claim_races_never_exceed_vested_amount`](src/test_race_conditions.rs) |
| V3 | **Cliff.** Nothing vests before `start_time + cliff_seconds`. At the cliff the full linear share since `start_time` becomes claimable. | [`prop_claimable_is_zero_before_cliff`](src/test.rs), [`prop_claim_after_cliff_yields_exact_cliff_amount`](src/test_fuzz.rs), [`test_cliff_exact_boundary`](src/test.rs) |
| V4 | **Bounded, monotonic schedule.** With an unchanged configuration, the vested amount never falls over time, never exceeds `total_amount`, and equals it from `start_time + duration_seconds` on. The preview and current-ledger read agree at generated timestamps, including cliff and schedule-end boundaries. | [`prop_vested_amount_monotonic`](src/test_fuzz.rs), [`prop_vested_never_exceeds_total`](src/test_fuzz.rs), [`prop_preview_vested_matches_ledger_vested`](src/test_fuzz.rs), [`prop_after_duration_all_tokens_vested`](src/test.rs), [`property_vested_preview_is_monotonic_capped_and_query_consistent`](src/test_escrow_logic.rs) |
| V5 | **Full clawback takes only unvested tokens.** `clawback` returns `total_amount - max(vested, claimed)` to the clawback admin. The vested, unclaimed part stays claimable. | [`test_vesting_flow`](src/test.rs), [`test_clawback_returns_unvested_to_admin`](src/test_escrow_logic.rs), [`property_clawback_caps_future_vesting_and_preserves_accounting`](src/test_escrow_logic.rs), [`test_no_token_loss_after_clawback_and_full_claim`](src/test_escrow_logic.rs) |
| V6 | **Clawback is final.** After `clawback` the grant is inactive and cannot be clawed back again, partially clawed back, extended or transferred. | [`test_clawback_twice_fails`](src/test_escrow_logic.rs), [`test_clawback_deactivates_future_vesting`](src/test_escrow_logic.rs) (repeat `clawback` only). **Untested** for `partial_clawback`, `extend_vesting` and the beneficiary-transfer calls. |
| V7 | **Partial clawback never goes below claimed.** The amount must be positive and must leave `total_amount >= claimed_amount`. `total_amount` falls by exactly that amount. Non-divisible grant amounts preserve accounting through integer rounding, and a one-stroop clawback at the maximum `i128` grant is covered. | [`prop_partial_clawback_exact_reduction`](src/test_fuzz.rs), [`prop_partial_clawback_preserves_rounding_and_cannot_replay`](src/test_fuzz.rs), [`partial_clawback_handles_one_stroop_of_maximum_supply`](src/test_fuzz.rs), [`property_partial_clawback_maintains_supply_conservation`](src/test_escrow_logic.rs) The `ClawbackBelowClaimed` and `InvalidClawbackAmount` rejections are **untested**. |
| V8 | **One claim and one clawback per ledger.** A second `claim`, or a second `clawback` / `partial_clawback`, in the same ledger fails with `LedgerReplayDetected`. The two guards are independent. | [`same_ledger_claim_replay_detected`](src/test.rs), [`same_ledger_clawback_replay_detected`](src/test.rs), [`partial_clawback_replay_protection`](src/test.rs), [`same_ledger_concurrent_claims_move_tokens_exactly_once`](src/test_race_conditions.rs), [`claim_and_clawback_race_in_same_ledger_conserve_total_funds`](src/test_race_conditions.rs) |
| V9 | **Time never runs backwards for payouts.** `claim` and `clawback` reject a ledger timestamp lower than the last one they saw. | [`claim_rejects_timestamp_regression`](src/test.rs), [`clawback_rejects_timestamp_regression`](src/test.rs) |
| V10 | **Valid schedule at creation.** `start_time > 0`, `duration_seconds > 0`, `cliff_seconds <= duration_seconds` and `amount > 0`. | [`initialize_with_zero_start_time_returns_error`](src/test.rs), [`initialize_with_zero_duration_returns_error`](src/test.rs), [`test_zero_amount_escrow_fails`](src/test_escrow_logic.rs), [`test_negative_amount_escrow_fails`](src/test_escrow_logic.rs) `InvalidDuration` (cliff longer than duration) is **untested**. |
| V11 | **Single initialization.** `initialize` succeeds once. One contract instance holds one grant. | **Untested** |
| V12 | **Pause stops payouts.** While paused, `claim`, `clawback` and `partial_clawback` fail with `ContractPaused`. | [`property_admin_can_pause_unpause_multiple_times`](src/test_escrow_logic.rs), [`property_admin_transfer_preserves_pause_state`](src/test_escrow_logic.rs) (`claim` only). **Untested** for both clawback calls. |
| V13 | **Role separation.** Every state-changing call needs the signature of the role in the table above. | **Untested**: the suite runs with `mock_all_auths()`, so no test submits a call from the wrong signer. |
| V14 | **Two-step beneficiary transfer.** Only one transfer can be pending, and it takes effect only when the new beneficiary signs. | **Untested** |
| V15 | **Expiring admin transfer.** A proposed admin can accept only up to and including `expires_after_ledger` (17,280 ledgers after the proposal). Proposing again restarts the window. | [`test_accept_expired_admin_transfer_fails`](src/test_escrow_logic.rs), [`test_accept_at_expiry_boundary_passes`](src/test_escrow_logic.rs), [`test_accept_one_after_expiry_boundary_fails`](src/test_escrow_logic.rs), [`test_repropose_resets_expiry`](src/test_escrow_logic.rs) |
| V16 | **Forward-only migration.** `migrate` never lowers `StateVersion`, never repeats a version, and never goes past the compiled `STATE_VERSION`. | [`test_migrate_exceeds_compiled_version_panics`](src/test_upgrade.rs) [`test_migrate_advances_then_rejects_downgrade`](src/test_upgrade.rs) is meant to cover the downgrade case, but its first `migrate(1)` fails because `initialize` already stores version 1. |

### Trust Assumptions

- **The clawback admin is trusted with the whole unclaimed balance**, not only the unvested part (see the first two limitations). It can also move the grant to any address with `transfer_beneficiary`, without the beneficiary's consent. Use a multisig or a policy contract.
- **The governance admin is trusted for liveness and for redirection.** It can pause `claim` indefinitely. It can also start a beneficiary transfer to an address it controls and accept it from there, which redirects the grant without the beneficiary signing.
- **The token is a standard SEP-41 token.** It must move exactly the requested amount. A fee-on-transfer or rebasing token breaks V1. For a Stellar Asset Contract token, the issuer may be able to freeze or claw back the escrow's balance.
- **The ledger timestamp is honest.** Vesting follows `env.ledger().timestamp()`. V9 only catches a clock that moves backwards.

### Threats Considered

| Threat | Mitigation | Remaining risk |
|---|---|---|
| Beneficiary claims twice or early | V2, V3, V8 | None known |
| Clawback takes earned tokens | V5 for `clawback` | `partial_clawback` and `extend_vesting` can both do this |
| Claim and clawback race in one ledger | Balances are updated before the transfer, and V1 holds in either order | None known |
| Beneficiary loses their key | `transfer_beneficiary` | Relies on the clawback admin. An older pending transfer can override it |
| Third party calls `initialize` first | The caller must fund the grant themselves, so no one else's tokens are at risk | The deployed instance becomes unusable. Deploy a new one |

### Known Limitations

- **`partial_clawback` can take vested tokens.** It checks `claimed_amount`, not the vested amount. A beneficiary with vested but unclaimed tokens can lose all of them.
- **`extend_vesting` is retroactive.** It stretches the whole schedule, so the vested amount drops immediately. If it drops below `claimed_amount`, claims pay nothing until the new schedule catches up.
- **Pause does not cover everything.** `extend_vesting`, `transfer_beneficiary` and the two-step beneficiary transfer still work while paused.
- **Pending beneficiary transfers do not expire**, and `transfer_beneficiary` does not clear them. A transfer started before `transfer_beneficiary` can still be accepted afterwards and overrides it. Only the current beneficiary can cancel one, even if the governance admin started it.
- **`set_admin` does not clear a pending proposal.** If the old admin proposed A and then called `set_admin(B)`, A can still call `accept_admin_transfer` before the proposal expires and take the role from B. Call `cancel_admin_transfer` first.
- **The clawback admin cannot be rotated.** If that key is lost, clawback, extension and direct beneficiary transfer are gone for this grant.
- **Clawed-back tokens go to the clawback admin**, not to the original funder.
- **A `claim` that pays nothing still uses up the ledger's claim slot.**
- **No on-chain upgrade.** The contract never calls `update_current_contract_wasm`, so its code is fixed once deployed. `mark_upgrade` only records a version number and accepts any value, including a lower one.

---

## Usage Examples

### Initializing a Vesting Escrow (`Soroban CLI`)

```bash
soroban contract invoke \
  --id <VESTING_CONTRACT_ID> \
  --source FUNDER_SECRET_KEY \
  -- \
  initialize \
  --funder <FUNDER_ADDRESS> \
  --beneficiary <EMPLOYEE_ADDRESS> \
  --token <ORGUSD_TOKEN_ADDRESS> \
  --start_time 1700000000 \
  --cliff_seconds 31536000 \
  --duration_seconds 126144000 \
  --amount 1000000000 \
  --clawback_admin <HR_ADMIN_ADDRESS> \
  --admin <GOV_ADMIN_ADDRESS>
```

### Claiming Vested Tokens

```bash
soroban contract invoke \
  --id <VESTING_CONTRACT_ID> \
  --source EMPLOYEE_SECRET_KEY \
  -- \
  claim
```

---

## Versioning & Upgrade Strategy (Issue #1591)

This contract integrates with the shared metadata module (`contracts/shared/metadata.rs`) to provide standardized version tracking and upgrade history.

### Version Tracking

The contract exposes version information via SEP-0034 functions:

```rust
pub fn version(env: Env) -> String {
    String::from_str(&env, VERSION)  // e.g., "1.0.0"
}

pub fn contract_metadata(env: Env) -> ContractMetadata {
    metadata::get_contract_metadata(&env)
}
```

### Semantic Versioning

This contract follows [Semantic Versioning 2.0.0](https://semver.org/):

| Version | Type | Example | Description |
|---------|------|---------|-------------|
| **MAJOR** | Breaking Change | `1.0.0` → `2.0.0` | Function signature changes, storage layout changes, invariant violations. |
| **MINOR** | Feature Addition | `1.0.0` → `1.1.0` | New public functions, new events, backwards-compatible enhancements. |
| **PATCH** | Bug Fix | `1.0.0` → `1.0.1` | Internal optimizations, security hardening, edge-case fixes. |

### Upgrade Workflow

When deploying a new version:

1. **Update `Cargo.toml`**: Bump version (e.g., `1.0.0` → `1.0.1`)
2. **Recompile**: New wasm binary includes updated `VERSION` constant
3. **Deploy**: New contract code on testnet/mainnet
4. **Mark Upgrade** (optional): Call `mark_upgrade()` to emit `ContractUpgradedEvent` for audit trail

### Current Version

- **Latest Stable**: `1.0.0` (Stellar Wave Program mainnet readiness)
- **Upgrade History**: Empty (genesis version)

### Mainnet Requirements

Before Stellar Wave Program mainnet deployment:
- Contract must be versioned at `1.0.0` or higher
- No `0.x.x` versions on mainnet
- Upgrade history must be traceable via emitted events
- All related contracts (`orgusd`, `bulk_payment`, etc.) must have synchronized versions

### Off-Chain Integration

Indexers and dashboards consume `VersionInitializedEvent` and `ContractUpgradedEvent` to:
- Track version transitions per contract across ledgers
- Alert on unexpected version jumps or rollbacks
- Build complete upgrade audit trail with timestamps and admin addresses
- Enable version-based access control logic (e.g., "reject claims if version < 1.0.5")

---

## Cross-References

- **`orgusd`**: Primary token asset for employee vesting grants.
- **`milestone_escrow`**: Provides milestone-based escrow as an alternative to time-based vesting.
- **`bulk_payment`**: Can execute initial grant funding in batches.
- **`shared/metadata.rs`**: Shared versioning and metadata module used across all PayD contracts.

## Fee-on-Transfer Token Behaviour (Issue #2081)

`initialize` records the nominal `amount` passed to `token::Client::transfer` without checking the contract's actual received balance delta. Fee-on-transfer tokens are **not supported**: the contract will hold fewer tokens than `total_amount`, causing final `claim` or `clawback` transfers to fail.

### Claim to a chosen destination

`claim_to(destination)` sends the currently claimable amount to the chosen
account. Only the beneficiary authorizes the call; the destination does not
authorize it. It shares accounting, pause, timestamp and replay checks with
`claim()`. Using the escrow contract itself as destination returns
`InvalidDestination`. The existing claim event records the beneficiary and
claimed amount; the token transfer records the delivery destination.

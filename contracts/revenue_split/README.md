# Revenue Split Contract (`revenue_split`)

The **Revenue Split Contract** distributes incoming revenue or payments among configured stakeholders based on basis-point percentages. It features asset allowlisting, remainder absorption for precision, cumulative tracking, and emergency pause controls.

---

## Purpose

Automating revenue sharing (e.g. platform fee splits, partner royalty distributions, dividend payments) requires deterministic basis-point calculations:
- Shares are configured using basis points (where 10,000 basis points = 100%).
- Strict floor-division per recipient ensures that no recipient can siphon unallocated dust at scale. Undistributed remainders are safely retained in the sender's account.
- Optional supported-asset allowlisting restricts distributions to verified tokens.
- Circuit breaker pause state halts distributions during emergency maintenance.

---

## Interface

### Public Functions

| Function | Parameters | Return Type | Access Control | Description |
|---|---|---|---|---|
| `name` | `env: Env` | `String` | Public | Returns contract name (`revenue_split`). |
| `version` | `env: Env` | `String` | Public | Returns contract version string (SEP-0034). |
| `author` | `env: Env` | `String` | Public | Returns package author metadata. |
| `init` | `env: Env, admin: Address, shares: Vec<RecipientShare>` | `Result<(), RevenueSplitError>` | Public (Once) | Initializes contract admin and recipient shares configuration. |
| `get_admin` | `env: Env` | `Result<Address, RevenueSplitError>` | Public | Returns current admin address. |
| `get_recipients` | `env: Env` | `Vec<RecipientShare>` | Public | Reads current recipient shares configuration. |
| `preview_distribution` | `env: Env, amount: i128` | `Result<Vec<DistributionPreview>, RevenueSplitError>` | Public | Previews calculated disbursement amounts without state changes. |
| `set_admin` | `env: Env, new_admin: Address` | `Result<(), RevenueSplitError>` | Admin Auth | Updates contract administrator. |
| `update_recipients` | `env: Env, new_shares: Vec<RecipientShare>` | `Result<(), RevenueSplitError>` | Admin Auth | Replaces recipient basis-point allocation. |
| `set_paused` | `env: Env, paused: bool` | `Result<(), RevenueSplitError>` | Admin Auth | Engages or disengages emergency circuit breaker. |
| `is_paused` | `env: Env` | `bool` | Public | Returns `true` if contract is currently paused. |
| `get_distribution_count` | `env: Env` | `u64` | Public | Returns total count of completed distributions. |
| `add_supported_asset` | `env: Env, token: Address` | `Result<(), RevenueSplitError>` | Admin Auth | Adds a token address to the distribution allowlist. |
| `remove_supported_asset` | `env: Env, token: Address` | `Result<(), RevenueSplitError>` | Admin Auth | Removes a token address from the allowlist. |
| `get_supported_assets` | `env: Env` | `Vec<Address>` | Public | Reads list of allowed token assets. |
| `is_asset_supported` | `env: Env, token: Address` | `bool` | Public | Checks if a token asset is eligible for distribution. |
| `distribute` | `env: Env, token: Address, from: Address, amount: i128` | `Result<(), RevenueSplitError>` | Sender Auth | Distributes `amount` of `token` from `from` across recipients. |
| `get_last_distribute_ledger` | `env: Env` | `u32` | Public | Reads ledger sequence of last distribution execution. |
| `get_total_distributed` | `env: Env, token: Address` | `i128` | Public | Reads cumulative total distributed for a specific token. |
| `bump_ttl` | `env: Env` | `Result<(), RevenueSplitError>` | Admin Auth | Bumps TTL for persistent contract state. |

---

## Storage Layout

State is maintained in Soroban `Instance` and `Persistent` storage.

| Key | Storage Domain | Value Type | Description / Key Pattern |
|---|---|---|---|
| `DataKey::Admin` | Persistent | `Address` | Contract administrator address. |
| `DataKey::Recipients` | Persistent | `Vec<RecipientShare>` | Configured recipient addresses and basis points. |
| `DataKey::LastDistributeLedger` | Persistent | `u32` | Last ledger sequence in which a distribution was processed. |
| `DataKey::TotalDistributed(Address)` | Persistent | `i128` | Cumulative amount distributed per token contract address. |
| `DataKey::Paused` | Instance | `bool` | Emergency circuit breaker pause flag. |
| `DataKey::DistributionCount` | Persistent | `u64` | Total completed distribution counter. |
| `DataKey::SupportedAssets` | Persistent | `Vec<Address>` | Allowlist of supported token contract addresses. |

---

## Security Considerations

1. **Share Validation (`TOTAL_BASIS_POINTS = 10,000`)**:
   - `validate_shares` asserts that total basis points equal exactly 10,000.
   - Rejects duplicate recipients (`DuplicateRecipient`) and zero-point allocations (`ZeroBasisPoints`).
   - Uses `checked_add` to prevent overflow manipulation of `u32` totals (`ShareOverflow`).
2. **Precision & Remainder Handling (Dust-Siphoning Prevention)**:
   - `build_distribution_preview` calculates each share strictly via integer floor-division: `(amount * basis_points) / 10000`.
   - **Audit Finding**: Naive remainder absorption (giving leftover division dust to the final recipient in the list) is vulnerable to exploitation. An attacker configured as the last recipient (even with 1 basis point / 0.01%) could siphon 100% of micro-distribution funds or disproportionate dust when other shares truncate to zero. By streaming small distributions, dust could be extracted at scale.
   - **Defense**: PayD enforces strict floor-rounding for all recipients. Undistributed dust remains with the sender (`from`) rather than being diverted to the final recipient. Comprehensive audit tests verify that the final recipient cannot siphon dust across single or streaming micro-distributions. In addition, `set_max_distribution_amount` and arithmetic overflow protections prevent manipulation across all value ranges.
3. **Replay Protection**:
   - `require_unique_ledger` enforces that only one distribution can be executed per ledger sequence (`LedgerReplayDetected`).
4. **Allowlist Policy**:
   - An empty `SupportedAssets` list allows any token asset (open policy). Once assets are added, unlisted assets are rejected with `UnsupportedAsset`.

---

## Invariants & Threat Model

### Roles

| Role | Authorized Functions | Capabilities & Scope |
|---|---|---|
| **Admin** (`DataKey::Admin`) | `set_admin`, `propose_admin_transfer`, `cancel_admin_transfer`, `update_recipients`, `set_paused`, `configure_circuit_breaker`, `force_circuit_state`, `record_circuit_failure`, `set_max_distribution_amount`, `add_supported_asset`, `remove_supported_asset`, `bump_ttl`, `mark_upgrade`, `migrate` | Full configuration and lifecycle control over recipients, pause/circuit-breaker state, asset allowlist, max distribution ceiling, TTL extensions, and upgrades. |
| **Proposed Admin** (`DataKey::PendingAdmin`) | `accept_admin_transfer` | Can accept a pending two-step admin transfer before `expires_after_ledger` (`ADMIN_TRANSFER_EXPIRY_LEDGERS = 17,280` ledgers). |
| **Sender** (`from: Address`) | `distribute` | Authorizes token transfers from their own balance (`from.require_auth()`) according to the active recipient split. |
| **Public (Unauthenticated)** | `init` (once), `name`, `version`, `author`, `deployed_version`, `upgrade_history`, `get_admin`, `get_pending_admin`, `get_pending_admin_transfer`, `get_recipients`, `preview_distribution`, `is_paused`, `get_circuit_config`, `get_circuit_state`, `get_circuit_metrics`, `get_distribution_count`, `get_max_distribution_amount`, `get_supported_assets`, `is_asset_supported`, `get_last_distribute_ledger`, `get_total_distributed` | Read-only inspection of contract state and distribution previews; `init` is callable once prior to initialization. |

### Invariants

| # | Invariant | Enforced By (Tests) |
|---|---|---|
| 1 | **Single initialization:** `init` succeeds at most once; subsequent calls fail with `AlreadyInitialized`, and admin-gated calls before initialization fail with `NotInitialized`. | [`test_initialization`](src/test.rs#L32), [`test_double_init`](src/test.rs#L108), [`test_set_admin_before_init_returns_not_initialized`](src/test.rs#L1097), [`test_get_admin_before_init_returns_not_initialized`](src/test.rs#L1112) |
| 2 | **Share validity:** Recipient list is non-empty, contains no duplicate addresses, has strictly positive basis points per recipient, does not overflow `u32`, and sums to exactly `TOTAL_BASIS_POINTS` (`10,000`). Invalid updates do not partially apply. | [`test_init_invalid_shares_sum`](src/test.rs#L60), [`test_init_duplicate_recipient`](src/test.rs#L81), [`test_update_recipients_rejects_zero_share`](src/test.rs#L294), [`test_update_recipients_invalid_set_does_not_partially_apply`](src/test.rs#L612), [`test_validate_shares_overflow_returns_share_overflow`](src/test.rs#L1126), [`test_update_recipients_rejects_duplicate`](src/test.rs#L2126) |
| 3 | **Conservation of funds & dust-siphoning prevention:** Every recipient receives `floor(amount * basis_points / 10_000)`. Total transferred never exceeds `amount`, and any rounding dust stays in `from` rather than leaking to the final recipient. | [`test_distribution`](src/test.rs#L136), [`test_distribution_rounding_never_over_distributes`](src/test.rs#L183), [`test_exploit_audit_final_recipient_dust_siphoning_prevented`](src/test.rs#L2161), [`test_exploit_audit_micro_streaming_dust_siphoning_at_scale`](src/test.rs#L2208), [`test_exploit_audit_multi_recipient_remainder_capture_prevented`](src/test.rs#L2262), [`test_exploit_audit_sub_basis_point_amounts_never_leak_to_last_recipient`](src/test.rs#L2312) |
| 4 | **Amount bounds & overflow safety:** Negative amounts fail with `InvalidAmount`, zero-amount distributions are no-ops, amounts exceeding `MaxDistributionAmount` fail with `AmountTooLarge`, and `i128` multiplication/accumulation overflows fail with `ArithmeticOverflow`. | [`test_distribute_noop_on_zero_amount`](src/test.rs#L1061), [`test_preview_distribution_negative_amount_returns_invalid_amount`](src/test.rs#L1165), [`test_distribute_negative_amount_returns_invalid_amount`](src/test.rs#L1194), [`test_set_max_distribution_amount_enforced`](src/test.rs#L1295), [`test_basis_point_multiplication_overflow_is_rejected`](src/test.rs#L1327) |
| 5 | **One distribution per ledger (replay protection):** Calling `distribute` twice in the same ledger sequence fails with `LedgerReplayDetected`. | [`test_distribute_replay_same_ledger`](src/test.rs#L476), [`test_distribute_allowed_different_ledgers`](src/test.rs#L529) |
| 6 | **Pause enforcement:** When `Paused` is `true`, `distribute` fails with `ContractPaused` and resumes normally after unpausing. | [`test_distribute_blocked_when_paused`](src/test.rs#L890), [`test_distribute_succeeds_after_unpause`](src/test.rs#L920) |
| 7 | **Asset allowlist enforcement:** When `SupportedAssets` is non-empty, distributing an unlisted token fails with `UnsupportedAsset`; cumulative totals are tracked independently per token. | [`test_multi_asset_distribution_tracks_each_token`](src/test.rs#L396), [`test_unsupported_asset_is_rejected_when_allowlist_configured`](src/test.rs#L438) |
| 8 | **Two-step admin transfer expiry:** A proposed admin can only accept before `expires_after_ledger`; expired proposals fail with `AdminTransferExpired`, and re-proposing resets the expiry window. | [`test_revenue_split_admin_transfer_flow`](src/test.rs#L2344), [`test_revenue_split_cancel_admin_transfer`](src/test.rs#L2372), [`test_revenue_split_accept_expired_admin_transfer_fails`](src/test.rs#L2396), [`test_revenue_split_repropose_resets_expiry`](src/test.rs#L2427), [`test_revenue_split_accept_at_expiry_boundary_passes`](src/test.rs#L2458), [`test_revenue_split_accept_one_after_expiry_boundary_fails`](src/test.rs#L2484) |
| 9 | **Monotonic schema migration:** `migrate` only advances `StateVersion` up to the compiled version and rejects downgrades or versions exceeding the compiled version. | [`test_state_survives_upgrade_simulation`](src/test_upgrade.rs#L55), [`test_migrate_advances_then_rejects_downgrade`](src/test_upgrade.rs#L76), [`test_migrate_exceeds_compiled_version_panics`](src/test_upgrade.rs#L86) |
| 10 | **Circuit breaker state machine:** Open circuits block `distribute` with `CircuitOpen`, cooldown transitions to `HalfOpen` allow a single probe per ledger (`CircuitHalfOpenProbeInFlight`), and a successful probe closes the circuit. | *Untested* |

### Trust Assumptions

- **Trusted Admin:** The admin is trusted not to redirect splits to malicious recipients, pause distributions indefinitely, or set `MaxDistributionAmount` to block legitimate payouts. In production, the admin should be a multisig or governance contract.
- **Standard SEP-41 Token Behavior:** Distributed tokens are assumed to implement standard Soroban token `transfer` semantics without malicious reentrancy or unexpected fee-on-transfer deductions.
- **Deployment Atomicity:** `init` is unauthenticated and must be invoked in the same deployment transaction (or immediately after deploy) to prevent front-running the initial `Admin` assignment.

### Known Limitations

- **Single-step `set_admin` remains available:** Alongside the safer two-step `propose_admin_transfer` / `accept_admin_transfer` flow, `set_admin` transfers admin rights immediately without confirmation from the new admin.
- **Global per-ledger replay guard:** `LastDistributeLedger` is global across all senders and tokens, so only one `distribute` call can succeed per ledger sequence.
- **Open asset policy by default:** Until at least one asset is added via `add_supported_asset`, any token address is accepted by `distribute`.
- **Recipient count gas scaling:** `distribute` iterates over all configured recipients in a single transaction; very large recipient lists may approach Soroban transaction resource limits.

---

## Usage Examples

### Initializing Revenue Split (`Soroban CLI`)

```bash
soroban contract invoke \
  --id <REVENUE_SPLIT_CONTRACT_ID> \
  --source ADMIN_SECRET_KEY \
  -- \
  init \
  --admin <ADMIN_ADDRESS> \
  --shares '[{"destination":"<FOUNDER_1>","basis_points":6000},{"destination":"<FOUNDER_2>","basis_points":4000}]'
```

### Executing a Distribution

```bash
soroban contract invoke \
  --id <REVENUE_SPLIT_CONTRACT_ID> \
  --source SENDER_SECRET_KEY \
  -- \
  distribute \
  --token <ORGUSD_TOKEN_ADDRESS> \
  --from <SENDER_ADDRESS> \
  --amount 100000000
```

---

## Cross-References

- **`orgusd`**: Common token distributed via revenue splits.
- **`bulk_payment`**: Can feed payment batches into revenue split contracts.

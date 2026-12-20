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

| Role | Held by | Can call | Authorization |
|---|---|---|---|
| **Admin** | `DataKey::Admin` | `set_admin`, `propose_admin_transfer`, `cancel_admin_transfer`, `update_recipients`, `set_paused`, `configure_circuit_breaker`, `force_circuit_state`, `record_circuit_failure`, `set_max_distribution_amount`, `add_supported_asset`, `remove_supported_asset`, `mark_upgrade`, `migrate`, `bump_ttl` | `admin.require_auth()` |
| **Pending admin** | `DataKey::PendingAdmin` | `accept_admin_transfer`, before expiry | `proposed.require_auth()` |
| **Sender** | `from` argument. Any account, no allowlist | `distribute`, from its own balance | `from.require_auth()` |
| **Recipient** | `DataKey::Recipients` | Nothing. Recipients only receive tokens | - |
| **Anyone** | - | `init` (once), `preview_distribution`, all `get_*` views, `is_paused`, `is_asset_supported`, `deployed_version`, `upgrade_history`, `name`, `version`, `author` | None |

### Invariants

Each row names the tests that fail if the invariant is broken. **Untested** means the property comes from reading `src/lib.rs` and no test in this crate covers it. Links point at files, not lines, so search for the test name.

> **Test status:** as of commit `43584c1` this crate's test module does not compile, so `cargo test -p revenue_split` runs none of the tests below. `src/test.rs` does not import `ADMIN_TRANSFER_EXPIRY_LEDGERS`, and `src/test_upgrade.rs` calls `distribute` without `from`. With both fixed locally, every test listed here passed except where a row says otherwise. Until that is repaired, treat the links as the intended coverage, not as a passing suite.
>
> [`contracts/rbac_tests.rs`](../rbac_tests.rs) has wrong-caller tests for this contract, but no crate includes that file, so it never runs. It is not counted as coverage here.

| # | Invariant | Enforced by |
|---|---|---|
| R1 | **No custody.** `distribute` moves tokens straight from `from` to the recipients. The contract never needs to hold a balance. | [`test_distribution`](src/test.rs), [`test_distribute_updates_ledger_state`](src/test.rs) That the contract balance stays at zero is **untested**. |
| R2 | **Conservation of funds.** Each recipient gets exactly `floor(amount * basis_points / 10_000)`. The total never exceeds `amount`, and the remainder, less than one unit per recipient, stays with `from`. | [`each_share_is_floor_of_its_basis_points`](src/test_fuzz.rs), [`total_never_exceeds_amount_and_dust_is_bounded`](src/test_fuzz.rs), [`test_distribution_rounding_never_over_distributes`](src/test.rs), [`test_exploit_audit_final_recipient_dust_siphoning_prevented`](src/test.rs), [`test_exploit_audit_micro_streaming_dust_siphoning_at_scale`](src/test.rs) |
| R3 | **Valid shares.** The stored split is never empty, has no duplicate address and no zero share, and adds up to exactly 10,000 basis points. | [`test_init_invalid_shares_sum`](src/test.rs), [`test_init_duplicate_recipient`](src/test.rs), [`test_update_recipients_rejects_zero_share`](src/test.rs), [`test_update_recipients_rejects_duplicate`](src/test.rs), [`test_basis_point_sum_validated_after_each_change`](src/test.rs), [`test_validate_shares_overflow_returns_share_overflow`](src/test.rs) An empty list passed to `init` or `update_recipients` is **untested**. |
| R4 | **Rejected updates change nothing.** A failed `update_recipients` leaves the old split in place, and an accepted one affects only later distributions. | [`test_update_recipients_invalid_set_does_not_partially_apply`](src/test.rs), [`test_historical_distributions_unaffected_by_changes`](src/test.rs) |
| R5 | **Amount bounds.** `distribute` rejects zero and negative amounts with `InvalidAmount`, and anything over the configured maximum with `AmountTooLarge`. | [`test_distribute_noop_on_zero_amount`](src/test.rs), [`test_distribute_negative_amount_returns_invalid_amount`](src/test.rs), [`non_positive_amounts_are_rejected`](src/test_fuzz.rs), [`test_set_max_distribution_amount_enforced`](src/test.rs) |
| R6 | **No silent overflow.** Arithmetic that does not fit in `i128` fails with `ArithmeticOverflow`. | [`huge_amounts_overflow_cleanly`](src/test_fuzz.rs), [`test_basis_point_multiplication_overflow_is_rejected`](src/test.rs) |
| R7 | **One distribution per ledger,** across all senders and tokens. | [`test_distribute_replay_same_ledger`](src/test.rs), [`test_distribute_allowed_different_ledgers`](src/test.rs) |
| R8 | **Asset allowlist.** When the allowlist is not empty, unlisted tokens fail with `UnsupportedAsset`; rejected distributions leave sender funds intact, and supported-asset changes handle duplicates and re-addition. | [`test_unsupported_asset_is_rejected_when_allowlist_configured`](src/test.rs), [`test_supported_asset_changes_preserve_funded_distributions`](src/test.rs) |
| R9 | **Accurate totals.** `TotalDistributed` grows by the amount actually paid, per token, and `DistributionCount` by one per success. | [`test_total_distributed_accumulates_across_calls`](src/test.rs), [`test_multi_asset_distribution_tracks_each_token`](src/test.rs), [`test_distribution_count_increments`](src/test.rs) |
| R10 | **An open circuit blocks distributions until the cooldown ends.** `distribute` fails with `CircuitOpen` until `recovery_cooldown_seconds` have passed since the last recorded state change. | [`test_distribute_blocked_when_paused`](src/test.rs), [`test_distribute_succeeds_after_unpause`](src/test.rs) This is weaker than a pause that lasts until it is lifted (see Known Limitations). The cooldown itself is **untested**. |
| R11 | **Half-open probing.** After the cooldown one distribution is let through. Success closes the circuit, and a second probe in the same ledger is rejected. | **Untested** |
| R12 | **Admin-only configuration.** Every configuration call needs the admin's signature, and `distribute` needs the signature of `from`. | **Untested**: the suite runs with `mock_all_auths()`, so no test submits a call from the wrong signer. |
| R13 | **Single initialization.** `init` succeeds once. Admin calls before it fail with `NotInitialized`. | [`test_double_init`](src/test.rs), [`test_set_admin_before_init_returns_not_initialized`](src/test.rs), [`test_get_admin_before_init_returns_not_initialized`](src/test.rs) |
| R14 | **Expiring admin transfer.** A proposed admin can accept only up to and including `expires_after_ledger` (17,280 ledgers after the proposal). Proposing again restarts the window. | [`test_revenue_split_accept_expired_admin_transfer_fails`](src/test.rs), [`test_revenue_split_accept_at_expiry_boundary_passes`](src/test.rs), [`test_revenue_split_accept_one_after_expiry_boundary_fails`](src/test.rs), [`test_revenue_split_repropose_resets_expiry`](src/test.rs) |
| R15 | **Forward-only migration.** `migrate` never lowers `StateVersion`, never repeats a version, and never goes past the compiled `STATE_VERSION`. | [`test_migrate_exceeds_compiled_version_panics`](src/test_upgrade.rs) [`test_migrate_advances_then_rejects_downgrade`](src/test_upgrade.rs) is meant to cover the downgrade case, but its first `migrate(1)` fails because `init` already stores version 1. |

### Trust Assumptions

- **The admin is trusted with the direction of all future funds.** It can replace every recipient at once, with no delay and no recipient consent. Use a multisig.
- **Senders check the split before signing.** `distribute` takes no expected recipients, so an `update_recipients` that lands first changes where the money goes. A sender's signature covers the resulting token transfers, so a wallet that shows them gives some protection.
- **The token is a standard SEP-41 token.** With a fee-on-transfer token, recipients get less than the recorded amounts.
- **Failure monitoring is off-chain.** The automatic circuit breaker needs an operator who calls `record_circuit_failure`.

### Threats Considered

| Threat | Mitigation | Remaining risk |
|---|---|---|
| A recipient collects rounding dust through many small payments | R2 | None known. Very small payments may pay some recipients nothing |
| Crafted shares pay out more than 100% | R3, R6 | None known |
| A distribution is submitted twice | R7, plus Soroban's own signature nonces | A new signed call in a later ledger is a new payment |
| Someone distributes a worthless token to inflate the counters | R8, if the allowlist is set. Totals are kept per token | `DistributionCount` is shared by all tokens |
| A stranger blocks distributions | None | One tiny distribution per ledger uses the global slot in R7. The allowlist makes this cost a listed token |
| Third party calls `init` first and becomes admin | None | Deploy and initialize in one transaction, then check `get_admin` |

### Known Limitations

- **A pause is not permanent and may not work at all.** `set_paused(true)` and `force_circuit_state(Open)` do not restart the cooldown clock. `distribute` reopens the circuit once `recovery_cooldown_seconds` (default 3,600) have passed since the last success or recorded state change. If the last distribution was over an hour ago, the next one goes through right after the pause. To hold a pause, also set a very long cooldown with `configure_circuit_breaker`.
- **Failed distributions never trip the breaker.** `distribute` records a failure and then returns an error, which rolls the record back. Only `record_circuit_failure` adds to the failure count.
- **Removing the last listed asset allows every token again**, because an empty allowlist means no restriction.
- **One failing recipient blocks everyone.** If any transfer fails, for example because of a missing trustline or a frozen account, the whole distribution reverts until the admin changes the split.
- **The number of recipients has no limit.** Validation compares every pair, and a large list can exceed the transaction's resource limits.
- **`set_admin` does not clear a pending proposal.** If the old admin proposed A and then called `set_admin(B)`, A can still call `accept_admin_transfer` before the proposal expires and take the role from B. Call `cancel_admin_transfer` first.
- **No on-chain upgrade.** The contract never calls `update_current_contract_wasm`, so its code is fixed once deployed. `mark_upgrade` only records a version string.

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

## Fee-on-Transfer Token Behaviour (Issue #2083)

`distribute` transfers each recipient's share directly from `from` to `payment.destination` without escrowing funds in the contract. With fee-on-transfer tokens, `TotalDistributed` records the gross `payment.amount` sent while each recipient receives `payment.amount` minus the token's transfer fee.

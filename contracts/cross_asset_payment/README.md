# Cross-Asset Payment Contract (`cross_asset_payment`)

The **Cross-Asset Payment Contract** facilitates cross-border and multi-currency payroll disbursements on Stellar / Soroban. Senders escrow a source asset into the contract, which anchors and off-chain routing services convert into a target asset for the final recipient.

---

## Purpose

Cross-border payouts often involve foreign exchange conversions where source assets (e.g., USDC or XLM) must be converted into local fiat-backed tokens (e.g., ORGUSD, ARS, or BRL) via off-chain anchors or DEX liquidity. The `cross_asset_payment` contract:
- Escrows source tokens safely upon payment initiation.
- Enables two-step admin transfers to prevent accidental loss of governance.
- Manages strict status lifecycle transitions (`pending` → `process` → `complete` / `failed`).
- Releases escrowed funds to recipients upon successful conversion or refunds senders if off-chain fulfillment fails.
- Features emergency circuit breaker pause controls.

---

## Interface

### Public Functions

| Function | Parameters | Return Type | Access Control | Description |
|---|---|---|---|---|
| `name` | `env: Env` | `String` | Public | Returns human-readable contract name (`cross_asset_payment`). |
| `version` | `env: Env` | `String` | Public | Returns contract version string (SEP-0034). |
| `author` | `env: Env` | `String` | Public | Returns package author metadata. |
| `init` | `env: Env, admin: Address` | `Result<(), CrossAssetPaymentError>` | Public (Once) | Initializes admin address and resets payment counter. |
| `bump_ttl` | `env: Env` | `()` | Admin | Extends TTL for persistent administrative state keys. |
| `propose_admin_transfer` | `env: Env, new_admin: Address` | `()` | Admin | Step 1 of two-step admin handoff; proposes `new_admin`. |
| `accept_admin_transfer` | `env: Env` | `Result<(), CrossAssetPaymentError>` | Proposed Admin | Step 2 of two-step admin handoff; caller becomes new admin. |
| `cancel_admin_transfer` | `env: Env` | `Result<(), CrossAssetPaymentError>` | Admin | Cancels pending admin transfer proposal. |
| `get_pending_admin` | `env: Env` | `Option<Address>` | Public | Returns pending admin address if a proposal exists. |
| `set_paused` | `env: Env, paused: bool` | `Result<(), CrossAssetPaymentError>` | Admin | Engages or disengages emergency circuit breaker. |
| `is_paused` | `env: Env` | `bool` | Public | Returns `true` if contract is currently paused. |
| `initiate_payment` | `env: Env, from: Address, amount: i128, asset: Address, receiver_id: String, target_asset: String, anchor_id: String` | `Result<u64, CrossAssetPaymentError>` | Sender Auth | Escrows source asset into contract and creates pending payment record. |
| `update_status` | `env: Env, payment_id: u64, new_status: Symbol` | `Result<(), CrossAssetPaymentError>` | Admin | Updates status symbol adhering to state machine transition rules. |
| `complete_payment` | `env: Env, admin: Address, payment_id: u64, recipient: Address` | `Result<(), CrossAssetPaymentError>` | Admin Auth | Releases escrowed source asset to recipient upon off-chain conversion completion. |
| `fail_payment` | `env: Env, admin: Address, payment_id: u64` | `Result<(), CrossAssetPaymentError>` | Admin Auth | Marks payment as failed and returns escrowed source asset to sender. |
| `get_payment` | `env: Env, payment_id: u64` | `Option<PaymentRecord>` | Public | Reads stored payment record by ID. |
| `get_payment_count` | `env: Env` | `u64` | Public | Reads total count of initiated payment records. |
| `get_last_payment_ledger` | `env: Env, sender: Address` | `u32` | Public | Reads ledger sequence of sender's last initiated payment. |

---

## Storage Layout

The contract manages state in `Persistent` storage with explicit TTL extensions.

| Key | Storage Domain | Value Type | Description / Key Pattern |
|---|---|---|---|
| `DataKey::Admin` | Persistent | `Address` | Active contract admin address. |
| `DataKey::PendingAdmin` | Persistent | `Address` | Nominated admin address awaiting acceptance. |
| `DataKey::PaymentCount` | Persistent | `u64` | Global counter for payment IDs. |
| `DataKey::Payment(u64)` | Persistent | `PaymentRecord` | Contains sender, amount, source asset, routing IDs, and status. |
| `DataKey::LastPaymentLedger(Address)` | Persistent | `u32` | Last ledger sequence in which sender initiated a payment. |
| `DataKey::Paused` | Persistent | `bool` | Emergency circuit breaker flag. |

### TTL Maintenance Strategy
- Persistent administrative keys (`Admin`, `PendingAdmin`, `PaymentCount`, `Paused`) are extended to `PERSISTENT_TTL_EXTEND_TO` (120,000 ledgers).
- Individual `PaymentRecord` keys are extended to `PAYMENT_TTL_EXTEND_TO` (1,500,000 ledgers ~90 days) on read/write.

### Querying Payments by Sender (Canonical Event Index)
- On-chain storage keys payments solely by `DataKey::Payment(u64)` to avoid unbounded per-sender list growth, storage bloat, and TTL-extension overhead.
- `PaymentInitiatedEvent` (emitting `payment_id` and `from`) is the canonical index: off-chain indexers should consume contract events to filter or paginate by sender, then fetch details via `get_payment`.

---

## Security Considerations

1. **Two-Step Admin Transfer**:
   - Transferring administrative authority requires `propose_admin_transfer` followed by explicit `accept_admin_transfer` by the proposed address. This prevents governance lockouts caused by typos.

2. **State Machine Validation**:
   - `pending` → `process`, `complete`, `failed`
   - `process` → `complete`, `failed`
   - `complete` & `failed` are terminal. Further transitions return `InvalidStatusTransition`.

3. **Circuit Breaker (`Paused` flag)**:
   - When paused, `initiate_payment`, `update_status`, `complete_payment`, and `fail_payment` are rejected with `ContractPaused`.

4. **Replay Protection**:
   - Senders cannot initiate multiple payments in the same ledger sequence (`LedgerReplayDetected`).

5. **Admin Auth Assertion**:
   - `complete_payment` and `fail_payment` enforce caller auth *before* checking state transitions to ensure unauthorized callers receive permission errors immediately.

6. **Off-Chain Routing Validation (Issue #1592)**:
   - **Critical Invariant**: The contract escrows the full `source_amount` upfront and releases it in its entirety upon `complete_payment`.
   - **Off-chain System Responsibility**: The backend anchor/routing system is responsible for converting the escrowed `source_amount` and delivering at least the promised destination amount to the beneficiary.
   - **Malicious Path Risk**: Malicious off-chain routing (e.g., a compromised anchor or adversarial path provider) could:
     - Convert the source amount at unfavorable rates
     - Pocket the difference between source → intermediate conversions
     - Deliver less than promised to the final recipient
   - **Mitigation**: 
     - Maintain explicit off-chain audit records for every payment's conversion path and actual amounts delivered.
     - Implement backend validation that verified amounts delivered ≥ expected minimum.
     - Use circuit breaker (`paused` flag) to halt releases if suspicious conversion patterns are detected.
     - Verify routing provider credentials and audit their conversion rates against market prices.

---

## Invariants & Threat Model

### Roles

| Role | Entry points | What it can do |
|---|---|---|
| **Admin** (`DataKey::Admin`) | `update_status`, `complete_payment`, `fail_payment`, `expire_payment`, `set_paused`, `propose_admin_transfer`, `cancel_admin_transfer`, `mark_upgrade`, `bump_ttl`, `migrate` | Decides the outcome of every payment, including who receives the escrowed funds, and can pause the contract. |
| **Proposed admin** (`DataKey::PendingAdmin`) | `accept_admin_transfer` | Takes over as admin within `ADMIN_TRANSFER_EXPIRY_LEDGERS` (17,280) ledgers of the proposal. |
| **Sender** (`from`) | `initiate_payment` | Escrows their own tokens. Has no control over the payment afterwards. |
| **Deployer** | `init` | One-time setup. Needs no signature. |
| **Anyone** | `name`, `version`, `author`, `deployed_version`, `upgrade_history`, `get_pending_admin`, `get_pending_admin_transfer`, `is_paused`, `get_payment`, `get_payment_count`, `get_last_payment_ledger` | Read-only. Some reads also extend storage TTLs. |

### Invariants

| # | Invariant | Tests |
|---|---|---|
| 1 | **Conservation:** for each asset, the contract holds exactly the sum of its `pending` and `process` payments. | [`test_invariant_escrow_equals_open_liabilities`](src/test_invariants.rs) |
| 2 | **Full payout:** completing a payment sends the whole escrowed amount to the recipient; failing or expiring it returns the whole amount to the original sender. | [`test_complete_payment_releases_funds`](src/test_escrow.rs), [`test_fail_payment_refunds_sender`](src/test_escrow.rs), [`test_invariant_escrow_equals_open_liabilities`](src/test_invariants.rs) |
| 3 | **Settled at most once:** `complete` and `failed` are final. No entry point can pay out or reopen such a payment. | [`test_invariant_payment_settles_at_most_once`](src/test_invariants.rs), [`test_double_settlement_prevented`](src/test_escrow.rs) |
| 4 | **No final status without moving funds:** `update_status` only allows `pending` → `process`. | [`test_update_status_cannot_bypass_settlement`](src/test_escrow.rs) |
| 5 | **Expiry deadline:** `expire_payment` works only after `expires_after_ledger` (17,280 ledgers after initiation). | [`test_invariant_expiry_only_after_deadline`](src/test_invariants.rs) |
| 6 | **Admin-only control:** every admin entry point fails without the admin's signature, and settlement rejects any other address with `AdminMismatch`. | [`test_invariant_admin_entrypoints_require_admin_auth`](src/test_invariants.rs), [`test_invariant_migrate_requires_admin_auth`](src/test_invariants.rs) |
| 7 | **Sender consent:** funds are escrowed only with the signature of `from`. | [`test_invariant_initiate_requires_sender_auth`](src/test_invariants.rs) |
| 8 | **Amount bounds:** a payment is between 10,000 and 50,000,000,000,000 base units (0.001 to 5,000,000 tokens at 7 decimals). | [`test_invariant_amount_bounds`](src/test_invariants.rs) |
| 9 | **One payment per sender per ledger.** | [`test_invariant_one_payment_per_sender_per_ledger`](src/test_invariants.rs) |
| 10 | **Pause:** while paused, no payment can be created, updated, completed, failed or expired. | [`test_invariant_pause_blocks_all_payment_operations`](src/test_invariants.rs) |
| 11 | **Single initialization:** `init` succeeds once. | [`test_init_twice`](src/test.rs) |
| 12 | **Two-step admin transfer:** the admin changes only when the proposed address accepts before expiry, and the old admin then loses control. | [`test_invariant_old_admin_loses_control_after_transfer`](src/test_invariants.rs), [`test_accept_at_expiry_boundary_passes`](src/test.rs), [`test_accept_one_after_expiry_boundary_fails`](src/test.rs) |
| 13 | **State version never decreases.** | [`test_invariant_state_version_never_decreases`](src/test_invariants.rs) |
| 14 | **Underfunded escrow fails safely:** if the contract holds less than the payment amount, settlement returns `ExternalTransferFailed` and the payment stays open. | [`test_invariant_underfunded_escrow_fails_without_settling`](src/test_invariants.rs) |

### Threats

| Threat | Mitigation | Residual risk |
|---|---|---|
| Admin key is stolen | Two-step admin transfer; use a multisig as admin | The attacker can complete every open payment to an address they control. They can also unpause, so a pause does not contain this threat. |
| Admin key is lost, or the admin stops responding | None on-chain | Open payments stay locked: `expire_payment` also needs the admin. |
| `init` is front-run | Redeploy if the wrong admin is set | `init` needs no signature, so anyone can claim an uninitialized contract. Initialize immediately and verify before use. |
| Anchor delivers less than promised | Off-chain reconciliation; see [Security Considerations](#security-considerations) item 6 | The contract never sees the converted amount. |
| Malicious or unusual token | Balance checks before transfers; final status is stored before the transfer in `complete_payment` and `fail_payment` | Senders choose the asset freely. A token that takes fees or can be clawed back leaves the escrow short for other payments in that asset. |
| Duplicate submission | One payment per sender per ledger | A retry in a later ledger creates a second payment. Clients need their own idempotency check. |

### Trust Assumptions

- The admin is trusted to settle honestly and on time, and to pass the right `recipient`. The contract does not link `recipient` to the stored `receiver_id`.
- The anchor named in `anchor_id` is trusted to convert and deliver. Routing fields are only checked for being non-empty and for `receiver_id` differing from `target_asset`.
- Assets follow standard SEP-41 transfer behaviour, without transfer fees.

### Known Limitations

- **Senders cannot cancel or reclaim a payment**, even after it expires.
- **A pause also blocks refunds**, including `fail_payment` and `expire_payment`.
- **There is no asset allowlist.**
- **`expire_payment` transfers before it stores the final status**, unlike the other two settlement paths. It relies on Soroban's built-in protection against re-entrancy.
- **`mark_upgrade` only records a version string.** It does not replace or verify the contract code.
- **`migrate` currently always fails,** because `init` already stores the highest supported version.
- **Many older tests are stale.** 49 tests in `test.rs`, `test_escrow.rs` and `test_upgrade.rs` fail, nearly all because they use amounts below the 10,000 minimum. The table above links only to passing tests.

---

## Usage Examples

### Initiating a Cross-Asset Payment (`Soroban CLI`)

```bash
soroban contract invoke \
  --id <CROSS_ASSET_CONTRACT_ID> \
  --source SENDER_SECRET_KEY \
  -- \
  initiate_payment \
  --from <SENDER_ADDRESS> \
  --amount 100000000 \
  --asset <USDC_TOKEN_ADDRESS> \
  --receiver_id "user_latam_99" \
  --target_asset "ARS" \
  --anchor_id "anchor_anchor_usd"
```

### Completing Payment & Releasing Funds

```bash
soroban contract invoke \
  --id <CROSS_ASSET_CONTRACT_ID> \
  --source ADMIN_SECRET_KEY \
  -- \
  complete_payment \
  --admin <ADMIN_ADDRESS> \
  --payment_id 1 \
  --recipient <RECIPIENT_ADDRESS>
```

---

## Cross-References

- **`bulk_payment`**: Interoperates for batch cross-asset payouts.
- **`asset_path_payment`**: Provides direct on-chain DEX path swaps as an alternative to off-chain anchor conversion.
- **`orgusd`**: Serves as a target stable asset for cross-border payroll settlement.

## Fee-on-Transfer Token Behaviour (Issue #2084)

`initiate_payment` transfers `amount` into the contract and records `record.amount` without checking the actual balance delta received. Fee-on-transfer tokens are **not supported**: a fee deducted on deposit leaves the contract unable to transfer the full `record.amount` during `complete_payment` or `fail_payment`.

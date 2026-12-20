# ORGUSD Custom Stable Asset Contract (`orgusd`)

The **ORGUSD Contract** manages the issuance, authorization, regulatory compliance (freeze/clawback), and SEP-0001 / SEP-0034 metadata for PayD's native USD stable asset on Stellar / Soroban.

---

## Purpose

ORGUSD acts as the digital USD stablecoin asset for organization payroll, settlement, and escrow contracts in PayD. It mirrors Stellar's native asset trustline flags (`auth_required`, `auth_revocable`, `clawback_enabled`) directly at the Soroban smart contract layer:
- **Admin-Gated Minting**: Only the authorized organization administrator can mint new supply.
- **KYC Authorization**: Account holders must be authorized before receiving tokens.
- **Regulatory Freeze**: Suspends transfers for specific addresses under regulatory hold.
- **Clawback**: Enables administrative recovery of funds in dispute or regulatory compliance scenarios.
- **SEP-0001 Metadata**: Synchronizes on-chain asset properties with `.well-known/stellar.toml`.

---

## Interface

### Public Functions

| Function | Parameters | Return Type | Access Control | Description |
|---|---|---|---|---|
| `initialize` | `env: Env, admin: Address` | `Result<(), OrgUsdError>` | Admin Auth (Once) | Initializes contract administrator and zero total supply. |
| `name` | `env: Env` | `String` | Public | Returns asset name (`ORGUSD`). |
| `version` | `env: Env` | `String` | Public | Returns contract version string (SEP-0034). |
| `author` | `env: Env` | `String` | Public | Returns package author metadata. |
| `sep1_metadata` | `env: Env` | `Sep1AssetMetadata` | Public | Returns SEP-0001 asset metadata matching `stellar.toml`. |
| `verify_sep1_metadata` | `env: Env, code: String, issuer: String, home_domain: String, display_decimals: u32, anchor_asset: String` | `bool` | Public | Verifies externally supplied metadata against on-chain expected values. |
| `total_supply` | `env: Env` | `Result<i128, OrgUsdError>` | Public | Returns current total minted supply of ORGUSD. |
| `balance` | `env: Env, account: Address` | `Result<i128, OrgUsdError>` | Public | Returns token balance of `account`. |
| `is_authorized` | `env: Env, account: Address` | `Result<bool, OrgUsdError>` | Public | Returns `true` if `account` is authorized to hold ORGUSD. |
| `is_frozen` | `env: Env, account: Address` | `Result<bool, OrgUsdError>` | Public | Returns `true` if `account` is currently frozen. |
| `authorize` | `env: Env, account: Address` | `Result<(), OrgUsdError>` | Admin Auth | Authorizes `account` to hold ORGUSD. |
| `revoke` | `env: Env, account: Address` | `Result<(), OrgUsdError>` | Admin Auth | Revokes `account`'s authorization. |
| `freeze` | `env: Env, account: Address` | `Result<(), OrgUsdError>` | Admin Auth | Freezes `account`, halting all incoming/outgoing transfers. |
| `unfreeze` | `env: Env, account: Address` | `Result<(), OrgUsdError>` | Admin Auth | Restores full transfer capabilities for `account`. |
| `mint` | `env: Env, to: Address, amount: i128` | `Result<(), OrgUsdError>` | Admin Auth | Mints new ORGUSD tokens into authorized account `to`. |
| `transfer` | `env: Env, from: Address, to: Address, amount: i128` | `Result<(), OrgUsdError>` | Sender Auth | Transfers tokens between two active, authorized accounts. |
| `burn` | `env: Env, from: Address, amount: i128` | `Result<(), OrgUsdError>` | Sender Auth | Caller burns their own tokens, reducing total supply. |
| `clawback` | `env: Env, from: Address, amount: i128` | `Result<(), OrgUsdError>` | Admin Auth | Admin forcibly reclaims tokens from `from`, reducing total supply. |

---

## Storage Layout

State is stored in Soroban `Instance` and `Persistent` storage.

| Key | Storage Domain | Value Type | Description / Key Pattern |
|---|---|---|---|
| `DataKey::Admin` | Instance | `Address` | Contract administrator address. |
| `DataKey::TotalSupply` | Instance | `i128` | Total outstanding ORGUSD token supply. |
| `DataKey::Balance(Address)` | Persistent | `i128` | Per-account token balance. |
| `DataKey::Authorized(Address)` | Persistent | `bool` | Account authorization flag. |
| `DataKey::Frozen(Address)` | Persistent | `bool` | Account regulatory freeze flag. |

---

## Security Considerations

1. **Minting & Supply Control**:
   - Only `Admin` can call `mint` or `clawback`.
   - Minting requires destination `to` to be `is_authorized = true` and `is_frozen = false`.
2. **Self-Transfer Guards**:
   - `transfer` rejects `from == to` early to conserve gas and prevent empty event pollution.
3. **Double-Spend & Compliance Checks**:
   - Every `transfer` validates that both `from` and `to` are authorized and unfrozen.
4. **Overflow Protection**:
   - All balance arithmetic (`checked_add`, `checked_sub`) guards against `i128` integer overflow/underflow.

---

## Invariants & Threat Model

### Roles

| Role | Entry points | What it can do |
|---|---|---|
| **Admin** (`DataKey::Admin`) | `authorize`, `revoke`, `freeze`, `unfreeze`, `mint`, `clawback`, `propose_mint`, `execute_mint`, `cancel_mint`, `propose_clawback`, `execute_clawback`, `cancel_clawback`, `set_timelock_delay`, `propose_admin_transfer`, `cancel_admin_transfer`, `bump_ttl`, `migrate` | Controls supply, who may hold ORGUSD, and who may move it. Can remove tokens from any account. |
| **Proposed admin** (`DataKey::PendingAdmin`) | `accept_admin_transfer` | Takes over as admin within `ADMIN_TRANSFER_EXPIRY_LEDGERS` (17,280) ledgers of the proposal. |
| **Holder** (`from`) | `transfer`, `burn` | Moves or destroys their own balance only. |
| **Deployer** | `initialize` | One-time setup. The address passed as `admin` must sign, but any address can be passed. |
| **Anyone** | `name`, `version`, `author`, `sep1_metadata`, `verify_sep1_metadata`, `total_supply`, `balance`, `is_authorized`, `is_frozen`, `get_pending_admin`, `get_pending_admin_transfer`, `get_pending_mint`, `get_pending_clawback` | Read-only. Some reads also extend storage TTLs. |

### Invariants

| # | Invariant | Tests |
|---|---|---|
| 1 | **Conservation:** `total_supply` equals the sum of all balances. Only mints raise it, only burns and clawbacks lower it, and transfers leave it unchanged. | [`test_invariant_supply_equals_sum_of_balances`](src/test_invariants.rs), [`test_burn_multiple_burns_maintain_accounting`](src/tests.rs), [`test_full_issuance_flow`](src/lib.rs) |
| 2 | **No overdraft or overflow:** balances never go negative, and an overflowing mint changes neither the balance nor the supply. | [`test_transfer_insufficient_funds_rejected`](src/tests.rs), [`test_burn_exceeding_balance_rejected`](src/tests.rs), [`test_clawback_insufficient_balance_rejected`](src/tests.rs), [`test_invariant_overflow_leaves_balances_and_supply_unchanged`](src/test_invariants.rs) |
| 3 | **Positive amounts only:** zero and negative amounts are rejected by `mint`, `transfer`, `burn` and `clawback`. | [`test_mint_zero_fails`](src/lib.rs), [`test_mint_rejects_negative_amount`](src/tests.rs), [`test_transfer_rejects_negative_amount`](src/tests.rs), [`test_burn_zero_amount_rejected`](src/tests.rs), [`test_burn_negative_amount_rejected`](src/tests.rs), [`test_clawback_zero_and_negative_amounts_rejected`](src/tests.rs) |
| 4 | **Positive amounts for time-locked operations:** `propose_mint` and `propose_clawback` reject zero and negative amounts with `ZeroAmount`. | [`test_invariant_timelocked_ops_reject_non_positive_amounts`](src/test_invariants.rs) |
| 5 | **Admin-only control:** every admin entry point fails without the admin's signature and changes nothing. | [`test_invariant_admin_entrypoints_require_admin_auth`](src/test_invariants.rs) (all except `migrate`, see limitations) |
| 6 | **Holder consent:** `transfer` and `burn` need the signature of `from`. Only the admin's clawback can move a balance without it. | [`test_invariant_transfer_requires_sender_auth`](src/test_invariants.rs), [`test_burn_unauthorized_user_cannot_burn_others_tokens`](src/tests.rs) |
| 7 | **Compliance gating:** both sides of a transfer, and the recipient of a mint, must be authorized and not frozen. | [`test_invariant_revoked_accounts_cannot_send_or_receive`](src/test_invariants.rs), [`test_transfer_fails_if_sender_frozen`](src/lib.rs), [`test_transfer_to_frozen_recipient_rejected`](src/tests.rs), [`test_mint_fails_for_unauthorized_account`](src/lib.rs), [`test_mint_to_frozen_account_rejected_without_state_change`](src/tests.rs) |
| 8 | **Time-lock:** a proposed mint or clawback cannot run before its delay has passed, runs at most once, and never runs after being cancelled. | [`test_invariant_timelocked_ops_wait_for_delay_and_run_once`](src/test_invariants.rs), [`test_invariant_cancelled_ops_never_execute`](src/test_invariants.rs) |
| 9 | **Time-locked mints re-check the recipient:** authorization and freeze status are evaluated at execution, not only at proposal. | [`test_invariant_timelocked_mint_rechecks_account_status`](src/test_invariants.rs) |
| 10 | **Single initialization:** `initialize` succeeds once. | [`test_double_initialize_fails`](src/lib.rs) |
| 11 | **Two-step admin transfer:** the admin changes only when the proposed address accepts before expiry. | [`test_accept_admin_transfer_allows_new_admin_operations`](src/lib.rs), [`test_accept_at_expiry_boundary_passes`](src/lib.rs), [`test_accept_one_after_expiry_boundary_fails`](src/lib.rs), [`test_cancel_admin_transfer_clears_pending`](src/lib.rs) |

### Threats

| Threat | Mitigation | Residual risk |
|---|---|---|
| Admin key is stolen | Two-step admin transfer; a `smart_wallet` multisig as admin (see [key custody](../../docs/ORGUSD_ADMIN_KEY_CUSTODY.md)) | Whoever controls the admin can mint without limit and claw back every balance immediately. |
| Admin key is lost | None on-chain | Supply, authorization and freezes can never be managed again. Holders can still transfer and burn. |
| `initialize` is front-run | Redeploy if the wrong admin is set | Between deployment and `initialize`, anyone can make themselves admin. Initialize immediately and verify before use. |
| Sanctioned or compromised holder moves funds | `freeze`, `revoke`, `clawback` | The holder can move or burn funds before the admin reacts. |
| Admin transfer goes to the wrong address | The new admin must accept; proposals expire and can be cancelled | None beyond the proposed address being malicious. |

### Trust Assumptions

- The admin is fully trusted. Nothing on-chain caps supply or limits clawbacks.
- USD backing is off-chain. The contract cannot prove that reserves match `total_supply`.
- `sep1_metadata` is compiled in. It is only as accurate as the matching `stellar.toml`.
- Time-locks rely on the ledger timestamp set by validators.

### Known Limitations

- **The time-lock is optional.** `mint` and `clawback` act immediately, and `set_timelock_delay` takes effect at once and accepts `0`. It protects against mistakes, not against a malicious admin ([`test_limitation_direct_mint_and_clawback_skip_the_timelock`](src/test_invariants.rs)).
- **There is no pause.** ORGUSD has no `set_paused`; the only way to stop movement is to freeze accounts one by one. It is therefore not part of the [pause drill](../MAINTENANCE_GUIDE.md#emergency-pause-drill).
- **Frozen and revoked holders can still burn** their own balance ([`test_burn_from_frozen_account_succeeds`](src/tests.rs)).
- **`migrate` always fails with `NotInitialized`.** It reads the admin from persistent storage, but `initialize` stores it in instance storage. `test_migrate_advances_then_rejects_downgrade` fails for this reason.
- **Not a full SEP-41 token.** There is no `approve`, `allowance`, `transfer_from`, `decimals` or `symbol`.
- **Contracts that hold ORGUSD must be authorized** like any other account, or transfers into and out of them fail.

---

## Usage Examples

### Authorizing an Account & Minting ORGUSD (`Soroban CLI`)

```bash
# Step 1: Admin authorizes recipient
soroban contract invoke \
  --id <ORGUSD_CONTRACT_ID> \
  --source ADMIN_SECRET_KEY \
  -- \
  authorize \
  --account <EMPLOYEE_ADDRESS>

# Step 2: Admin mints 1,000 ORGUSD (100000 with 2 decimals)
soroban contract invoke \
  --id <ORGUSD_CONTRACT_ID> \
  --source ADMIN_SECRET_KEY \
  -- \
  mint \
  --to <EMPLOYEE_ADDRESS> \
  --amount 100000
```

---

## Cross-References

- **`bulk_payment`**: Uses ORGUSD for batch payroll payments.
- **`vesting_escrow`**: Escrows ORGUSD for employee equity/token vesting schedules.
- **`revenue_split`**: Distributes ORGUSD revenue among stakeholders.

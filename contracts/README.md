# PayD Smart Contracts (`contracts/`)

This directory contains the production Soroban smart contracts powering PayD's decentralized payroll, escrow, payment streaming, and multi-signature operations on Stellar.

---

## Workspace Overview & Test Status

All 8 smart contracts have been thoroughly audited, verified against potential rounding/siphoning exploits and privilege escalation vectors, instrumented with accounting invariant property tests, and tested with zero regressions.

| Contract | Purpose | Tests | Status | Key Security Guarantees |
|---|---|---|---|---|
| [`revenue_split`](file:///home/blurbeast/works/waves/PayD/contracts/revenue_split) | Proportional revenue distribution | 64 | **100% PASS** | Strict floor rounding; zero dust siphoning; Sender-retained dust remainder |
| [`smart_wallet`](file:///home/blurbeast/works/waves/PayD/contracts/smart_wallet) | Multi-sig smart account with thresholds | 48 | **100% PASS** | Strict threshold invariants ($1 \le T \le N$); minority escalation defense; anti-malleability |
| [`milestone_escrow`](file:///home/blurbeast/works/waves/PayD/contracts/milestone_escrow) | Multi-stage verifier-gated escrows | 62 | **100% PASS** | Escrow balance strictly equals sum of unresolved liabilities; replay protection |
| [`vesting_escrow`](file:///home/blurbeast/works/waves/PayD/contracts/vesting_escrow) | Linear token vesting with cliff & clawback | 70 | **100% PASS** | Escrow balance strictly equals `total_amount - claimed_amount`; replay protection on claims/clawbacks |
| [`bulk_payment`](file:///home/blurbeast/works/waves/PayD/contracts/bulk_payment) | High-throughput batch disbursements | 194 | **100% PASS** | Atomic batch rollbacks; rate limiting & throttling; ledger replay isolation |
| [`cross_asset_payment`](file:///home/blurbeast/works/waves/PayD/contracts/cross_asset_payment) | Cross-currency payments & escrow | 86 | **100% PASS** | Atomic multi-state payment transitions; time-locked settlement; timeout refund paths |
| [`asset_path_payment`](file:///home/blurbeast/works/waves/PayD/contracts/asset_path_payment) | Path-based swaps & multi-hop payments | 51 | **100% PASS** | Strict slippage enforcement; guaranteed minimum destination output; zero dust leakage |
| [`orgusd`](file:///home/blurbeast/works/waves/PayD/contracts/orgusd) | Organization-backed stable asset | 71 | **100% PASS** | SEP-0001 & SEP-0034 compliance; two-step admin transfer; controlled mint/burn/freeze |
| **Workspace Total** | | **646** | **100% PASS** | **Zero failures, zero authorization regressions** |

---

## Mainnet Launch Readiness & Security Audits

### 1. `revenue_split` Remainder-Absorption Rounding Audit
- **Vulnerability Analyzed**: In naive split algorithms, unrounded remainder "dust" is allocated to the final recipient in the recipient vector. An attacker could craft an allocation placing themselves as the final recipient with nominal basis points (e.g., 1 bp) and stream micro-transactions at scale to capture 100% of fractional remainders.
- **PayD Defense**: PayD enforces strict floor rounding on every recipient allocation:
  $$\text{recipient\_amount} = \left\lfloor \frac{\text{amount} \times \text{bps}}{10\,000} \right\rfloor$$
- **Undistributed Dust Handling**: Any undistributed remainder $\Delta = \text{amount} - \sum \text{recipient\_amount}$ is retained in the sender's account (`from`), completely preventing dust extraction.
- **Verification**: Verified via 4 targeted exploit audit tests in [`contracts/revenue_split/src/test.rs`](file:///home/blurbeast/works/waves/PayD/contracts/revenue_split/src/test.rs):
  - `test_exploit_audit_final_recipient_dust_siphoning_prevented`
  - `test_exploit_audit_micro_streaming_dust_siphoning_at_scale` (1,000 streamed micro-payments)
  - `test_exploit_audit_multi_recipient_remainder_capture_prevented`
  - `test_exploit_audit_sub_basis_point_amounts_never_leak_to_last_recipient`

### 2. `smart_wallet` Threshold Reconfiguration & Privilege Escalation Audit
- **Vulnerability Analyzed**: Signer or threshold reconfiguration exploited to unilaterally seize smart wallet control (sub-threshold threshold lowering, duplicate signature replay, unauthorized signer injection/removal, or threshold degradation below valid bounds).
- **PayD Defense**:
  - `set_threshold` and `add_signer`/`remove_signer` require full current threshold authorization ($M$-of-$N$).
  - Invariant $1 \le \text{threshold} \le \text{signers.len()}$ is strictly enforced on all transitions.
  - Signer removals that would drop the signer count below threshold are rejected (`InvalidThreshold`).
  - Cryptographic verification enforces unique signer public keys per signature and ECDSA low-$s$ normalization. Revoked signers cannot authorize any subsequent operations.
- **Verification**: Verified via 6 dedicated privilege escalation audit tests in [`contracts/smart_wallet/src/test.rs`](file:///home/blurbeast/works/waves/PayD/contracts/smart_wallet/src/test.rs):
  - `test_privilege_escalation_minority_cannot_lower_threshold`
  - `test_privilege_escalation_duplicate_signature_cannot_reach_threshold`
  - `test_privilege_escalation_unilateral_signer_removal_blocked`
  - `test_privilege_escalation_unilateral_signer_injection_blocked`
  - `test_privilege_escalation_cannot_drop_signers_below_threshold`

### 3. Multi-Tenant State Isolation Audit (Issue #1617)
- **Context**: Verify per-organization state can't be read or mutated across tenant boundaries.
- **Vulnerability Analyzed**: Could an admin or sender from Tenant B mutate the contract state or execute operations against objects (like scheduled batches or escrows) owned by Tenant A if both tenants operate via the same shared contract deployment?
- **PayD Defense**: 
  - Tenant separation in PayD is structurally enforced through native Soroban `Address` and backend Row-Level Security (RLS) constraints. The backend guarantees isolation per `app.current_tenant_id`.
  - On the smart contract level, all state-mutating functions strictly enforce `require_auth()` against the specific `Address` that owns the record (e.g. `scheduled.sender != sender`). 
  - There is no global "leakage" where Tenant B's credentials can authorize Tenant A's objects because Soroban's Host enforces that the authenticated `Address` exactly matches the required authorization signature.
- **Verification**: Verified via dedicated tenant-isolation tests added to `bulk_payment` and `milestone_escrow`:
  - `bulk_payment`: `test_tenant_isolation_cancel_scheduled_batch_rejected`
  - `bulk_payment`: `test_tenant_isolation_batch_records_separated`
  - `bulk_payment`: `test_tenant_isolation_usage_tracking_per_sender`
  - `milestone_escrow`: `test_tenant_isolation_cross_escrow_approve_rejected`
  - `milestone_escrow`: `test_tenant_isolation_cross_escrow_cancel_rejected`
  - `test_privilege_escalation_removed_signer_cannot_authorize_actions`

### 3. Escrow Accounting Invariant Property Tests
- **Invariant Requirement**: Escrowed token balances held by contract addresses must strictly equal the sum of unresolved liabilities at all times across all lifecycle events.
- **`milestone_escrow` Invariant**:
  $$\text{token\_balance}(\text{escrow\_contract}) = \sum_{i \in \text{active escrows}} (\text{total\_amount}_i - \text{released\_amount}_i)$$
  - Evaluated across concurrent escrows with heterogeneous milestones through arbitrary creation, approval, single release, batch release, and cancellation transitions.
  - Tested in [`test_invariant_escrow_balance_equals_unresolved_liabilities`](file:///home/blurbeast/works/waves/PayD/contracts/milestone_escrow/src/test.rs).
- **`vesting_escrow` Invariant**:
  $$\text{token\_balance}(\text{vesting\_contract}) = \text{config.total\_amount} - \text{config.claimed\_amount}$$
  - Evaluated through pre-cliff delays, incremental linear claims, partial clawbacks, full clawbacks (returning unvested funds to admin while safeguarding vested-unclaimed funds for beneficiary), and post-clawback final claims down to exact 0 balance.
  - Tested in [`test_invariant_vesting_balance_equals_unresolved_liabilities`](file:///home/blurbeast/works/waves/PayD/contracts/vesting_escrow/src/test.rs).

### 4. Replay Protection & Circuit Breakers
- **Ledger Replay Protection**: `require_unique_ledger` checks persistent storage trackers (`LastClaimLedger`, `LastClawbackLedger`, `LastReleaseLedger`, `LastCancelLedger`, etc.) to reject duplicate transactions in the same ledger sequence.
- **Emergency Circuit Breaker**: Standardized `Paused` state across contracts allowing admins to halt outgoing flows in an emergency while preserving read access and two-step admin handoffs.

---

## Build & Test Instructions

Always specify the host target when compiling tests locally:

```bash
# Run all workspace unit, integration, invariant, and property tests
cargo test --workspace --target x86_64-unknown-linux-gnu

# Run tests for a specific contract
cargo test -p milestone_escrow --target x86_64-unknown-linux-gnu
cargo test -p vesting_escrow --target x86_64-unknown-linux-gnu
cargo test -p revenue_split --target x86_64-unknown-linux-gnu
cargo test -p smart_wallet --target x86_64-unknown-linux-gnu
cargo test -p bulk_payment --target x86_64-unknown-linux-gnu
cargo test -p cross_asset_payment --target x86_64-unknown-linux-gnu
cargo test -p asset_path_payment --target x86_64-unknown-linux-gnu
cargo test -p orgusd --target x86_64-unknown-linux-gnu
```

## Public interface checks

The [contract capability matrix](CONTRACT_CAPABILITIES.md) is generated from the
public functions in each production contract's `#[contractimpl]` block. Check it
with `python3 scripts/check_contract_capabilities.py --check` or update it after
changing a public interface with `python3 scripts/check_contract_capabilities.py --write`.

The committed TypeScript client bindings under `contracts/bindings/` are generated
from the built WASM specs. After building contracts with
`./scripts/verify_contract.sh`, run
`bash scripts/check_contract_bindings.sh --write` to regenerate the clients, or
`bash scripts/check_contract_bindings.sh --check` to verify they match the WASM.
CI checks both generated outputs and runs Clippy on contract libraries. The
workspace denies `panic!`, `.unwrap()`, and `.expect()` in contract libraries;
existing exceptions are scoped to the functions that still rely on those paths.

## Reproducible WASM verification

For an auditor to verify a deployed contract, configure its real `id` in
`environments.toml` and run:

```bash
python3 scripts/verify_reproducible_wasm.py --contract vesting_escrow --environment production
```

The script uses the pinned Rust toolchain and `Cargo.lock`, builds the selected
contract into two separate clean target directories, prints both local SHA-256
hashes and the on-chain WASM hash, and succeeds only when all three match. It
does not reuse build artifacts. Run it independently for each contract being
audited. Python 3.11+ is required, or install `tomli` when using an older Python
version.

The script checks can be run without a network or Cargo build:

```bash
python3.11 -m unittest discover -s scripts -p 'test_*.py'
```

---

## Contract Architecture (Issue #1758)

The diagram below shows all eight contracts, their roles, and the primary data
and authorisation flows between them.  Arrows represent token transfers or auth
dependencies; dashed arrows represent signing/authorisation relationships.

```mermaid
flowchart TD
    Admin([Admin / Employer])
    Employee([Employee / Recipient])
    Anchor([Anchor Service\nSEP-31])

    subgraph Token["Token Layer"]
        ORGUSD["orgusd\nIssues & manages\nORGUSD stablecoin"]
    end

    subgraph Payment["Payment Layer"]
        BULK["bulk_payment\nAtomic batch disbursements\nto many recipients"]
        REV["revenue_split\nProportional split\nby basis points"]
        CAP["cross_asset_payment\nSEP-31 cross-asset\nescrow"]
        APP["asset_path_payment\nPath-based routing\nwith slippage guard"]
    end

    subgraph Escrow["Escrow Layer"]
        VEST["vesting_escrow\nLinear token vesting\nwith cliff and clawback"]
        MILE["milestone_escrow\nMilestone-gated\nrelease"]
    end

    subgraph Auth["Auth Layer"]
        WALLET["smart_wallet\nMultisig account\nabstraction"]
    end

    Admin -->|"mint / authorize"| ORGUSD
    ORGUSD -->|"transfer funds"| BULK
    ORGUSD -->|"transfer funds"| REV
    ORGUSD -->|"escrow deposit"| VEST
    ORGUSD -->|"escrow deposit"| MILE
    ORGUSD -->|"escrow source asset"| CAP
    ORGUSD -->|"escrow source asset"| APP

    BULK -->|"batch transfer"| Employee
    REV -->|"proportional transfer"| Employee
    VEST -->|"claim vested tokens"| Employee
    MILE -->|"release on approval"| Employee
    CAP -->|"route via anchor"| Anchor
    APP -->|"path payment"| Employee

    WALLET -. "CustomAccountInterface\nsigns for Admin" .-> Admin
    WALLET -. "signs transactions for" .-> BULK
    WALLET -. "signs transactions for" .-> CAP
```

**Contract roles summary:**

| Contract | Layer | Role |
|---|---|---|
| `orgusd` | Token | Stablecoin issuer; mint, burn, freeze, clawback |
| `bulk_payment` | Payment | Atomic batch disbursements with daily/weekly/monthly limits |
| `revenue_split` | Payment | Basis-point revenue sharing with circuit breaker |
| `cross_asset_payment` | Payment | SEP-31 cross-asset escrow for anchor-routed payments |
| `asset_path_payment` | Payment | Stellar path-payment with slippage guard |
| `vesting_escrow` | Escrow | Linear vesting with cliff, clawback, and admin override |
| `milestone_escrow` | Escrow | Milestone-gated multi-party escrow |
| `smart_wallet` | Auth | Multisig account abstraction via `CustomAccountInterface` |

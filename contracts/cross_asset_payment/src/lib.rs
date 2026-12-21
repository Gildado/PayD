//! Escrow-based cross-asset payments with admin controls and settlement tracking.
#![no_std]

use soroban_sdk::{
    Address, Env, String, Symbol, contract, contracterror, contractevent, contractimpl,
    contracttype, symbol_short, token,
};

const STATE_VERSION: u32 = 1;

// ── Errors ────────────────────────────────────────────────────────────────────

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum CrossAssetPaymentError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidAmount = 4,
    EmptyRoutingFields = 5,
    PaymentNotFound = 6,
    PaymentNotPending = 7,
    InvalidStatusTransition = 8,
    AdminMismatch = 9,
    LedgerReplayDetected = 10,
    ContractPaused = 11,
    SameReceiverAndAsset = 12,
    NotProposedAdmin = 13,
    NoPendingAdminTransfer = 14,
    ExternalTransferFailed = 15,
    PaymentNotExpired = 16,
    UpgradeVersionUnchanged = 17,
    AdminTransferExpired = 18,
}

/// Emitted when the current admin proposes a new admin (two-step transfer).
#[contractevent]
pub struct AdminTransferProposedEvent {
    pub current_admin: Address,
    pub proposed_admin: Address,
}

/// Emitted when the proposed admin accepts the transfer and becomes the new admin.
#[contractevent]
pub struct AdminTransferAcceptedEvent {
    pub old_admin: Address,
    pub new_admin: Address,
}

/// Emitted when the current admin cancels a pending admin transfer.
/// Mirrors the shape of `AdminTransferProposedEvent` so off-chain monitors
/// can correlate a cancellation with the original proposal (#877).
#[contractevent]
pub struct AdminTransferCancelledEvent {
    pub admin: Address,
    pub cancelled_admin: Address,
}

// ── Events ────────────────────────────────────────────────────────────────────

#[contractevent]
pub struct PaymentInitiatedEvent {
    #[topic]
    pub payment_id: u64,
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct PaymentStatusUpdatedEvent {
    #[topic]
    pub payment_id: u64,
    pub new_status: Symbol,
}

#[contractevent]
pub struct EscrowReleasedEvent {
    #[topic]
    pub payment_id: u64,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent]
pub struct EscrowRefundedEvent {
    #[topic]
    pub payment_id: u64,
    pub sender: Address,
    pub amount: i128,
}

#[contractevent]
pub struct CrossContractFailureEvent {
    #[topic]
    pub payment_id: u64,
    pub asset: Address,
    pub attempted_amount: i128,
    pub reason: Symbol,
}

/// Emitted when the contract is paused or unpaused (circuit breaker).
#[contractevent]
pub struct ContractStatusChangedEvent {
    pub paused: bool,
    pub admin: Address,
}

#[contractevent]
pub struct VersionInitializedEvent {
    pub version: String,
    pub timestamp: u64,
}

#[contractevent]
pub struct ContractUpgradedEvent {
    pub admin: Address,
    pub previous_version: String,
    pub new_version: String,
    pub ledger_sequence: u32,
}

// ── Storage types ─────────────────────────────────────────────────────────────

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    Payment(u64),
    PaymentCount,
    /// Tracks the last ledger sequence in which a payment was initiated (per sender).
    LastPaymentLedger(Address),
    /// Proposed next admin awaiting acceptance (two-step admin transfer).
    PendingAdmin,
    Paused,
    ContractVersion,
    UpgradeHistory,
    StateVersion,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct PaymentRecord {
    pub from: Address,
    pub amount: i128,
    pub asset: Address,
    pub receiver_id: String,
    pub target_asset: String,
    pub anchor_id: String,
    pub status: Symbol,
    pub expires_after_ledger: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct UpgradeRecord {
    pub admin: Address,
    pub previous_version: String,
    pub new_version: String,
    pub ledger_sequence: u32,
    pub timestamp: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct PendingAdminTransfer {
    pub proposed: Address,
    pub expires_after_ledger: u32,
}

const PERSISTENT_TTL_THRESHOLD: u32 = 20_000;
const PERSISTENT_TTL_EXTEND_TO: u32 = 120_000;
const PAYMENT_TTL_THRESHOLD: u32 = 100_000;
const PAYMENT_TTL_EXTEND_TO: u32 = 1_500_000;
const PAYMENT_TIMEOUT_LEDGERS: u32 = 17_280;
/// Storage layout version written by `init` and advanced by `migrate`.
const STATE_VERSION: u32 = 1;
pub const ADMIN_TRANSFER_EXPIRY_LEDGERS: u32 = 17_280;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const ERR_CROSS_ASSET_PAYMENT_LEDGER_REPLAY_DETECTED: &str = "ERR_CROSS_ASSET_PAYMENT_LEDGER_REPLAY_DETECTED: sender already initiated a payment in this ledger";

#[contract]
pub struct CrossAssetPaymentContract;

#[contractimpl]
impl CrossAssetPaymentContract {
    // ── SEP-0034 Contract Metadata ───────────────────────────

    /// Returns the human-readable contract name (SEP-0034).
    pub fn name(env: Env) -> String {
        String::from_str(&env, env!("CARGO_PKG_NAME"))
    }

    /// Returns the contract version string (SEP-0034).
    pub fn version(env: Env) -> String {
        String::from_str(&env, VERSION)
    }

    /// Returns the contract author / organization (SEP-0034).
    pub fn author(env: Env) -> String {
        String::from_str(&env, env!("CARGO_PKG_AUTHORS"))
    }

    /// Returns the current admin address.
    pub fn get_admin(env: Env) -> Result<Address, CrossAssetPaymentError> {
        env.storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)
    }

    /// Initializes the contract with an admin and resets the payment counter.
    pub fn init(env: Env, admin: Address) -> Result<(), CrossAssetPaymentError> {
        if env.storage().persistent().has(&DataKey::Admin) {
            return Err(CrossAssetPaymentError::AlreadyInitialized);
        }
        env.storage().persistent().set(&DataKey::Admin, &admin);
        env.storage()
            .persistent()
            .set(&DataKey::PaymentCount, &0u64);
        env.storage()
            .persistent()
            .set(&DataKey::ContractVersion, &String::from_str(&env, VERSION));
        env.storage().persistent().set(
            &DataKey::UpgradeHistory,
            &soroban_sdk::Vec::<UpgradeRecord>::new(&env),
        );
        Self::bump_core_ttl(&env);
        Self::check_state_version(&env);
        VersionInitializedEvent {
            version: String::from_str(&env, VERSION),
            timestamp: env.ledger().timestamp(),
        }
        .publish(&env);
        Ok(())
    }

    pub fn deployed_version(env: Env) -> String {
        env.storage()
            .persistent()
            .get(&DataKey::ContractVersion)
            .unwrap_or_else(|| String::from_str(&env, VERSION))
    }

    pub fn upgrade_history(env: Env) -> soroban_sdk::Vec<UpgradeRecord> {
        env.storage()
            .persistent()
            .get(&DataKey::UpgradeHistory)
            .unwrap_or_else(|| soroban_sdk::Vec::new(&env))
    }

    pub fn mark_upgrade(env: Env, new_version: String) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;

        Self::require_admin(&env);
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)?;
        let previous_version = Self::deployed_version(env.clone());
        if previous_version == new_version {
            return Err(CrossAssetPaymentError::UpgradeVersionUnchanged);
        }
        let mut history = Self::upgrade_history(env.clone());
        history.push_back(UpgradeRecord {
            admin: admin.clone(),
            previous_version: previous_version.clone(),
            new_version: new_version.clone(),
            ledger_sequence: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        });
        env.storage()
            .persistent()
            .set(&DataKey::ContractVersion, &new_version);
        env.storage()
            .persistent()
            .set(&DataKey::UpgradeHistory, &history);
        Self::bump_core_ttl(&env);
        ContractUpgradedEvent {
            admin,
            previous_version,
            new_version,
            ledger_sequence: env.ledger().sequence(),
        }
        .publish(&env);
        Ok(())
    }

    /// Extends TTL for critical config and counter keys.
    pub fn bump_ttl(env: Env) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_admin(&env);
        Self::bump_core_ttl(&env);
        Ok(())
    }

    // ── Two-step admin transfer (Issue #192 / Part 47) ────────────────────

    /// Proposes a new admin address. The current admin must authorize this call.
    ///
    /// The proposed admin must then call `accept_admin_transfer` to complete
    /// the handoff. Only one pending transfer can exist at a time; calling this
    /// again replaces the previous proposal.
    #[allow(clippy::panic)]
    pub fn propose_admin_transfer(
        env: Env,
        new_admin: Address,
    ) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;

        let current_admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)?;
        current_admin.require_auth();

        if new_admin == current_admin {
            panic!("new admin must differ from the current admin");
        }

        let pending = PendingAdminTransfer {
            proposed: new_admin.clone(),
            expires_after_ledger: env
                .ledger()
                .sequence()
                .saturating_add(ADMIN_TRANSFER_EXPIRY_LEDGERS),
        };

        env.storage()
            .persistent()
            .set(&DataKey::PendingAdmin, &pending);
        env.storage().persistent().extend_ttl(
            &DataKey::PendingAdmin,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        Self::bump_core_ttl(&env);

        AdminTransferProposedEvent {
            current_admin,
            proposed_admin: new_admin,
        }
        .publish(&env);
        Ok(())
    }

    /// Accepts the pending admin transfer. Must be called by the proposed admin.
    ///
    /// On success the caller becomes the new admin and the pending proposal is
    /// cleared, completing the two-step handoff.
    pub fn accept_admin_transfer(env: Env) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;

        let pending: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(CrossAssetPaymentError::NoPendingAdminTransfer)?;

        if env.ledger().sequence() > pending.expires_after_ledger {
            return Err(CrossAssetPaymentError::AdminTransferExpired);
        }

        pending.proposed.require_auth();

        let old_admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)?;

        env.storage()
            .persistent()
            .set(&DataKey::Admin, &pending.proposed);
        env.storage().persistent().remove(&DataKey::PendingAdmin);
        Self::bump_core_ttl(&env);

        AdminTransferAcceptedEvent {
            old_admin,
            new_admin: pending.proposed,
        }
        .publish(&env);

        Ok(())
    }

    /// Cancels the pending admin transfer proposal. Only the current admin may call this.
    /// Emits `AdminTransferCancelledEvent` including the cancelled proposed admin so
    /// off-chain monitors can see which proposal was withdrawn (#877).
    #[allow(clippy::expect_used)]
    pub fn cancel_admin_transfer(env: Env) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;

        let current_admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)?;
        current_admin.require_auth();

        let pending: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .expect("No pending admin transfer to cancel");

        env.storage().persistent().remove(&DataKey::PendingAdmin);
        Self::bump_core_ttl(&env);

        AdminTransferCancelledEvent {
            admin: current_admin,
            cancelled_admin: pending.proposed,
        }
        .publish(&env);
        Ok(())
    }

    /// Returns the pending admin address if a transfer has been proposed, or `None`.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        let pending: PendingAdminTransfer = env.storage().persistent().get(&DataKey::PendingAdmin)?;
        if env.ledger().sequence() > pending.expires_after_ledger {
            None
        } else {
            Some(pending.proposed)
        }
    }

    /// Returns the full pending admin transfer record including expiry sequence.
    pub fn get_pending_admin_transfer(env: Env) -> Option<PendingAdminTransfer> {
        env.storage().persistent().get(&DataKey::PendingAdmin)
    }

    /// Pauses or unpauses the contract (admin-only circuit breaker).
    ///
    /// When paused, all payment operations (`initiate_payment`,
    /// `update_status`, `complete_payment`, `fail_payment`) are
    /// rejected with `ContractPaused`. Administrative and read-only
    /// functions remain available.
    #[allow(clippy::expect_used)]
    pub fn set_paused(env: Env, paused: bool) -> Result<(), CrossAssetPaymentError> {
        Self::require_admin(&env);
        let key = DataKey::Paused;
        env.storage().persistent().set(&key, &paused);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .expect("Not initialized");
        ContractStatusChangedEvent { paused, admin }.publish(&env);
        Ok(())
    }

    /// Returns whether the contract is currently paused.
    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    /// Initiates a cross-asset payment and escrows the source asset in the contract.
    ///
    /// ### Token Handling (Issue #2084)
    /// - Failed `token::Client::transfer` calls abort atomically, leaving payment state unchanged.
    /// - `complete_payment` and `fail_payment` set terminal status before transferring funds out.
    /// - Assumes standard SEP-41 1:1 transfers; fee-on-transfer tokens are not supported.
    pub fn initiate_payment(
        env: Env,
        from: Address,
        amount: i128,
        asset: Address,
        receiver_id: String,
        target_asset: String,
        anchor_id: String,
    ) -> Result<u64, CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;
        // Reject dust (<0.001) and absurdly large (>5M) payments
        if amount < 10_000 || amount > 50_000_000_000_000 {
            return Err(CrossAssetPaymentError::InvalidAmount);
        }
        if receiver_id.is_empty() || target_asset.is_empty() || anchor_id.is_empty() {
            return Err(CrossAssetPaymentError::EmptyRoutingFields);
        }
        if receiver_id == target_asset {
            return Err(CrossAssetPaymentError::SameReceiverAndAsset);
        }

        from.require_auth();
        let token_client = token::Client::new(&env, &asset);
        if token_client.balance(&from) < amount {
            return Err(CrossAssetPaymentError::ExternalTransferFailed);
        }
        Self::require_unique_ledger(&env, &from)?;

        let payment_id = Self::increment_payment_count(&env);
        token_client.transfer(&from, env.current_contract_address(), &amount);

        let record = PaymentRecord {
            from,
            amount,
            asset,
            receiver_id,
            target_asset,
            anchor_id,
            status: symbol_short!("pending"),
            expires_after_ledger: env
                .ledger()
                .sequence()
                .saturating_add(PAYMENT_TIMEOUT_LEDGERS),
        };

        Self::store_payment(&env, payment_id, &record);
        PaymentInitiatedEvent {
            payment_id,
            from: record.from.clone(),
            amount: record.amount,
        }
        .publish(&env);

        Ok(payment_id)
    }

    /// Updates the stored status for a payment record (admin only).
    ///
    /// Enforces state machine rules:
    /// - `pending` may transition to `process`, `complete`, or `failed`.
    /// - `process` may transition to `complete` or `failed`.
    /// - `complete` and `failed` are terminal — no further transitions allowed.
    pub fn update_status(
        env: Env,
        payment_id: u64,
        new_status: Symbol,
    ) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_admin(&env);

        let mut record = Self::load_payment(&env, payment_id)?;
        Self::validate_status_transition(&record.status, &new_status)?;

        record.status = new_status.clone();
        Self::store_payment(&env, payment_id, &record);

        PaymentStatusUpdatedEvent {
            payment_id,
            new_status,
        }
        .publish(&env);
        Ok(())
    }

    /// Completes a pending payment and releases escrowed funds to the recipient.
    pub fn complete_payment(
        env: Env,
        admin: Address,
        payment_id: u64,
        recipient: Address,
    ) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_matching_admin(&env, &admin)?;

        let mut record = Self::load_payment(&env, payment_id)?;
        Self::require_processable_status(&record)?;

        let token_client = token::Client::new(&env, &record.asset);
        if token_client.balance(&env.current_contract_address()) < record.amount {
            CrossContractFailureEvent {
                payment_id,
                asset: record.asset,
                attempted_amount: record.amount,
                reason: symbol_short!("release"),
            }
            .publish(&env);
            return Err(CrossAssetPaymentError::ExternalTransferFailed);
        }
        // Checks-effects-interactions (#1581): persist the terminal status
        // before the external token call so no state is left stale if the
        // callee ever re-enters or the call panics mid-way.
        record.status = symbol_short!("complete");
        Self::store_payment(&env, payment_id, &record);
        token_client.transfer(&env.current_contract_address(), &recipient, &record.amount);

        PaymentStatusUpdatedEvent {
            payment_id,
            new_status: symbol_short!("complete"),
        }
        .publish(&env);
        EscrowReleasedEvent {
            payment_id,
            recipient,
            amount: record.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Marks a pending payment as failed and refunds escrowed funds to the sender.
    pub fn fail_payment(
        env: Env,
        admin: Address,
        payment_id: u64,
    ) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_matching_admin(&env, &admin)?;

        let mut record = Self::load_payment(&env, payment_id)?;
        Self::require_processable_status(&record)?;

        let token_client = token::Client::new(&env, &record.asset);
        if token_client.balance(&env.current_contract_address()) < record.amount {
            CrossContractFailureEvent {
                payment_id,
                asset: record.asset,
                attempted_amount: record.amount,
                reason: symbol_short!("refund"),
            }
            .publish(&env);
            return Err(CrossAssetPaymentError::ExternalTransferFailed);
        }
        // Checks-effects-interactions (#1581): status is written first.
        record.status = symbol_short!("failed");
        Self::store_payment(&env, payment_id, &record);
        token_client.transfer(
            &env.current_contract_address(),
            &record.from,
            &record.amount,
        );

        PaymentStatusUpdatedEvent {
            payment_id,
            new_status: symbol_short!("failed"),
        }
        .publish(&env);
        EscrowRefundedEvent {
            payment_id,
            sender: record.from,
            amount: record.amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn expire_payment(
        env: Env,
        admin: Address,
        payment_id: u64,
    ) -> Result<(), CrossAssetPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_matching_admin(&env, &admin)?;

        let record = Self::load_payment(&env, payment_id)?;
        Self::require_processable_status(&record)?;
        if env.ledger().sequence() <= record.expires_after_ledger {
            return Err(CrossAssetPaymentError::PaymentNotExpired);
        }

        CrossContractFailureEvent {
            payment_id,
            asset: record.asset.clone(),
            attempted_amount: record.amount,
            reason: symbol_short!("timeout"),
        }
        .publish(&env);
        Self::refund_loaded_payment(&env, payment_id, record)
    }

    /// Returns the stored payment details when present.
    pub fn get_payment(env: Env, payment_id: u64) -> Option<PaymentRecord> {
        let key = DataKey::Payment(payment_id);
        let record = env.storage().persistent().get(&key);
        if record.is_some() {
            env.storage().persistent().extend_ttl(
                &key,
                PAYMENT_TTL_THRESHOLD,
                PAYMENT_TTL_EXTEND_TO,
            );
        }
        record
    }

    /// Returns the total number of payments created by this contract.
    pub fn get_payment_count(env: Env) -> u64 {
        let key = DataKey::PaymentCount;
        let count = env.storage().persistent().get(&key).unwrap_or(0);
        if env.storage().persistent().has(&key) {
            env.storage().persistent().extend_ttl(
                &key,
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_EXTEND_TO,
            );
        }
        count
    }

    /// Returns the last ledger in which the sender initiated a payment.
    pub fn get_last_payment_ledger(env: Env, sender: Address) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::LastPaymentLedger(sender))
            .unwrap_or(0)
    }

    // ── Private helpers ───────────────────────────────────────────────────

    fn increment_payment_count(env: &Env) -> u64 {
        Self::bump_core_ttl(env);
        let mut count: u64 = env
            .storage()
            .persistent()
            .get(&DataKey::PaymentCount)
            .unwrap_or(0);
        count += 1;
        env.storage()
            .persistent()
            .set(&DataKey::PaymentCount, &count);
        env.storage().persistent().extend_ttl(
            &DataKey::PaymentCount,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        count
    }

    fn load_payment(env: &Env, payment_id: u64) -> Result<PaymentRecord, CrossAssetPaymentError> {
        let key = DataKey::Payment(payment_id);
        let record: Option<PaymentRecord> = env.storage().persistent().get(&key);
        let record = record.ok_or(CrossAssetPaymentError::PaymentNotFound)?;
        env.storage()
            .persistent()
            .extend_ttl(&key, PAYMENT_TTL_THRESHOLD, PAYMENT_TTL_EXTEND_TO);
        Ok(record)
    }

    fn store_payment(env: &Env, payment_id: u64, record: &PaymentRecord) {
        let key = DataKey::Payment(payment_id);
        env.storage().persistent().set(&key, record);
        env.storage()
            .persistent()
            .extend_ttl(&key, PAYMENT_TTL_THRESHOLD, PAYMENT_TTL_EXTEND_TO);
    }

    fn require_pending_status(record: &PaymentRecord) -> Result<(), CrossAssetPaymentError> {
        if record.status != symbol_short!("pending") {
            return Err(CrossAssetPaymentError::PaymentNotPending);
        }
        Ok(())
    }

    fn require_processable_status(record: &PaymentRecord) -> Result<(), CrossAssetPaymentError> {
        if record.status != symbol_short!("pending") && record.status != symbol_short!("process") {
            return Err(CrossAssetPaymentError::PaymentNotPending);
        }
        Ok(())
    }

    fn refund_loaded_payment(
        env: &Env,
        payment_id: u64,
        mut record: PaymentRecord,
    ) -> Result<(), CrossAssetPaymentError> {
        let token_client = token::Client::new(env, &record.asset);
        if token_client.balance(&env.current_contract_address()) < record.amount {
            return Err(CrossAssetPaymentError::ExternalTransferFailed);
        }

        token_client.transfer(
            &env.current_contract_address(),
            &record.from,
            &record.amount,
        );

        record.status = symbol_short!("failed");
        Self::store_payment(env, payment_id, &record);

        PaymentStatusUpdatedEvent {
            payment_id,
            new_status: symbol_short!("failed"),
        }
        .publish(env);
        EscrowRefundedEvent {
            payment_id,
            sender: record.from,
            amount: record.amount,
        }
        .publish(env);
        Ok(())
    }

    /// Validates that a status transition is allowed by the state machine.
    ///
    /// `update_status` may only advance a payment to `process`.
    /// Terminal transitions (`complete`, `failed`) must go through
    /// `complete_payment` or `fail_payment` so escrowed funds are
    /// always transferred — never left stranded.
    ///
    /// Allowed transitions via `update_status`:
    /// - `pending` → `process`
    /// - `complete` and `failed` are terminal (no further transitions).
    fn validate_status_transition(
        current: &Symbol,
        new: &Symbol,
    ) -> Result<(), CrossAssetPaymentError> {
        let pending = symbol_short!("pending");
        let process = symbol_short!("process");
        let complete = symbol_short!("complete");
        let failed = symbol_short!("failed");

        // Terminal states cannot transition further
        if *current == complete || *current == failed {
            return Err(CrossAssetPaymentError::InvalidStatusTransition);
        }

        // pending can only go to process via update_status.
        // Terminal transitions (complete/failed) must go through
        // complete_payment/fail_payment to ensure funds move.
        if *current == pending {
            if *new == process {
                return Ok(());
            }
            return Err(CrossAssetPaymentError::InvalidStatusTransition);
        }

        // process can only go to complete or failed, but those must go
        // through complete_payment/fail_payment (which also transfer funds).
        if *current == process {
            return Err(CrossAssetPaymentError::InvalidStatusTransition);
        }

        // Unknown current status — reject
        Err(CrossAssetPaymentError::InvalidStatusTransition)
    }

    #[allow(clippy::expect_used)]
    fn require_admin(env: &Env) {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .expect("Not initialized");
        admin.require_auth();
    }

    /// Returns `ContractPaused` if the circuit breaker is engaged.
    fn require_not_paused(env: &Env) -> Result<(), CrossAssetPaymentError> {
        if env
            .storage()
            .persistent()
            .get(&DataKey::Paused)
            .unwrap_or(false)
        {
            return Err(CrossAssetPaymentError::ContractPaused);
        }
        Ok(())
    }

    fn require_matching_admin(env: &Env, admin: &Address) -> Result<(), CrossAssetPaymentError> {
        // Auth check first — unauthorized callers are rejected before any
        // internal state (payment status, paused flag) is consulted (#880).
        admin.require_auth();
        let stored_admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)?;
        if stored_admin != *admin {
            return Err(CrossAssetPaymentError::AdminMismatch);
        }
        Ok(())
    }

    fn require_unique_ledger(env: &Env, sender: &Address) -> Result<(), CrossAssetPaymentError> {
        let current_ledger = env.ledger().sequence();
        let key = DataKey::LastPaymentLedger(sender.clone());
        let last_ledger: u32 = env.storage().persistent().get(&key).unwrap_or(0);
        if last_ledger == current_ledger && current_ledger != 0 {
            return Err(CrossAssetPaymentError::LedgerReplayDetected);
        }
        env.storage().persistent().set(&key, &current_ledger);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        Ok(())
    }

    fn bump_core_ttl(env: &Env) {
        for key in [
            DataKey::Admin,
            DataKey::PaymentCount,
            DataKey::Paused,
            DataKey::ContractVersion,
            DataKey::UpgradeHistory,
        ] {
            if env.storage().persistent().has(&key) {
                env.storage().persistent().extend_ttl(
                    &key,
                    PERSISTENT_TTL_THRESHOLD,
                    PERSISTENT_TTL_EXTEND_TO,
                );
            }
        }
    }

    /// Idempotent: initialises `StateVersion` to `STATE_VERSION` in persistent
    /// storage on first call after deployment or WASM swap.  Issue #1755.
    fn check_state_version(env: &Env) {
        let version: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::StateVersion)
            .unwrap_or(0);
        if version < STATE_VERSION {
            env.storage()
                .persistent()
                .set(&DataKey::StateVersion, &STATE_VERSION);
            env.storage().persistent().extend_ttl(
                &DataKey::StateVersion,
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_EXTEND_TO,
            );
        }
    }

    /// Admin-only state migration entrypoint (Issue #1755).
    ///
    /// Advances the stored `StateVersion` to `to_version`.  Downgrades
    /// (to_version ≤ current) are rejected; exceeding the compiled constant
    /// panics to surface a deploy mismatch before any state is written.
    pub fn migrate(env: Env, to_version: u32) -> Result<(), CrossAssetPaymentError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(CrossAssetPaymentError::NotInitialized)?;
        admin.require_auth();
        let current: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::StateVersion)
            .unwrap_or(0);
        if to_version <= current {
            return Err(CrossAssetPaymentError::UpgradeVersionUnchanged);
        }
        assert!(
            to_version <= STATE_VERSION,
            "migrate: to_version exceeds compiled STATE_VERSION"
        );
        env.storage()
            .persistent()
            .set(&DataKey::StateVersion, &to_version);
        env.storage().persistent().extend_ttl(
            &DataKey::StateVersion,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        Ok(())
    }
}

mod test;

#[cfg(test)]
mod test_admin_transfer;

#[cfg(test)]
mod test_escrow;

#[cfg(test)]
mod test_upgrade;

#[cfg(test)]
mod test_invariants;

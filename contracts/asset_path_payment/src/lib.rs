//! Path-based asset payments with slippage protection and persistent payment records.
#![no_std]

use soroban_sdk::{
    Address, Env, String, Symbol, Vec, contract, contracterror, contractevent, contractimpl,
    contracttype, symbol_short, token,
};

/// Errors for path payment operations
#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum PathPaymentError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InsufficientBalance = 4,
    InvalidAmount = 5,
    PathNotFound = 6,
    SlippageExceeded = 7,
    NoLiquidity = 8,
    PaymentNotFound = 9,
    PaymentNotPending = 10,
    InvalidPath = 11,
    PriceImpactTooHigh = 12,
    TransferFailed = 13,
    ContractPaused = 14,
    SelfPayment = 15,
    LedgerReplayDetected = 16,
    UpgradeVersionUnchanged = 17,
    SameAdmin = 18,
    NoPendingAdminTransfer = 19,
    NotProposedAdmin = 20,
    AdminTransferExpired = 21,
}

/// Storage keys
#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    PaymentCount,
    Payment(u64),
    Paused,
    StateVersion,
    LastPaymentLedger(Address),
    ContractVersion,
    UpgradeHistory,
    PendingAdmin,
}

/// Path hop representing intermediate asset in path payment
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PathHop {
    pub asset: Address,
    pub pool_id: Option<Address>,
}

/// Payment record for tracking path payments
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PathPaymentRecord {
    pub from: Address,
    pub to: Address,
    pub source_asset: Address,
    pub dest_asset: Address,
    pub source_amount: i128,
    pub dest_min_amount: i128,
    pub maximum_source_amount: i128,
    pub actual_dest_amount: Option<i128>,
    pub actual_source_amount: Option<i128>,
    pub path: Vec<Address>,
    pub status: Symbol,
    pub error_message: Option<String>,
    pub partial_failure: bool,
}

/// Event emitted when a path payment is initiated
#[contractevent]
pub struct PathPaymentInitiated {
    #[topic]
    pub payment_id: u64,
    pub from: Address,
    pub to: Address,
    pub source_asset: Address,
    pub dest_asset: Address,
    pub source_amount: i128,
    pub dest_min_amount: i128,
}

/// Event emitted when a path payment completes
#[contractevent]
pub struct PathPaymentCompleted {
    #[topic]
    pub payment_id: u64,
    pub actual_source_amount: i128,
    pub actual_dest_amount: i128,
}

/// Event emitted when a stale pending path payment is expired by the admin.
/// The escrowed `source_amount` stays in the contract until the admin withdraws it.
#[contractevent]
pub struct PathPaymentExpired {
    #[topic]
    pub payment_id: u64,
    pub from: Address,
    pub source_asset: Address,
    pub source_amount: i128,
}

/// Event emitted when a path payment fails
#[contractevent]
pub struct PathPaymentFailed {
    #[topic]
    pub payment_id: u64,
    pub error_code: u32,
    pub error_message: String,
    pub partial_failure: bool,
}

/// Emitted when the contract is paused or unpaused (circuit breaker).
#[contractevent]
pub struct ContractStatusChangedEvent {
    pub paused: bool,
    pub admin: Address,
}

/// Event emitted when tokens are withdrawn from the contract
#[contractevent]
pub struct WithdrawEvent {
    #[topic]
    pub asset: Address,
    pub amount: i128,
    pub to: Address,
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

#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct UpgradeRecord {
    pub admin: Address,
    pub previous_version: String,
    pub new_version: String,
    pub ledger_sequence: u32,
    pub timestamp: u64,
}

/// Stored under [`DataKey::PendingAdmin`] for two-step admin transfer with expiry.
#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct PendingAdminTransfer {
    pub proposed: Address,
    pub expires_after_ledger: u32,
}

/// Emitted when a two-step admin transfer is proposed.
#[contractevent]
pub struct AdminTransferProposedEvent {
    pub current_admin: Address,
    pub proposed_admin: Address,
}

/// Emitted when the proposed admin accepts the transfer.
#[contractevent]
pub struct AdminTransferAcceptedEvent {
    pub old_admin: Address,
    pub new_admin: Address,
}

/// Emitted when the current admin cancels a pending transfer.
#[contractevent]
pub struct AdminTransferCancelledEvent {
    pub admin: Address,
    pub cancelled_admin: Address,
}

const PERSISTENT_TTL_THRESHOLD: u32 = 20_000;
const PERSISTENT_TTL_EXTEND_TO: u32 = 120_000;
const PAYMENT_TTL_THRESHOLD: u32 = 100_000;
const PAYMENT_TTL_EXTEND_TO: u32 = 1_500_000;
/// Ledgers after initiation before a still-pending payment may be expired (~1 day at 5 s/ledger).
pub const PATH_PAYMENT_TIMEOUT_LEDGERS: u32 = 17_280;
const STATE_VERSION: u32 = 1;
/// Ledgers a pending admin-transfer proposal is valid for (~1 day at 5 s/ledger).
pub const ADMIN_TRANSFER_EXPIRY_LEDGERS: u32 = 17_280;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
pub const ERR_ASSET_PATH_PAYMENT_LEDGER_REPLAY_DETECTED: &str = "ERR_ASSET_PATH_PAYMENT_LEDGER_REPLAY_DETECTED: sender already initiated a payment in this ledger";

#[contract]
pub struct AssetPathPaymentContract;

#[contractimpl]
impl AssetPathPaymentContract {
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
    pub fn get_admin(env: Env) -> Result<Address, PathPaymentError> {
        env.storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(PathPaymentError::NotInitialized)
    }

    /// Initialize the contract with an admin address
    #[allow(clippy::panic)]
    pub fn init(env: Env, admin: Address) {
        if env.storage().persistent().has(&DataKey::Admin) {
            panic!("Already initialized");
        }
        env.storage().persistent().set(&DataKey::Admin, &admin);
        env.storage()
            .persistent()
            .set(&DataKey::PaymentCount, &0u64);
        env.storage()
            .persistent()
            .set(&DataKey::ContractVersion, &String::from_str(&env, VERSION));
        env.storage()
            .persistent()
            .set(&DataKey::UpgradeHistory, &Vec::<UpgradeRecord>::new(&env));
        Self::check_state_version(&env);
        Self::bump_core_ttl(&env);
        VersionInitializedEvent {
            version: String::from_str(&env, VERSION),
            timestamp: env.ledger().timestamp(),
        }
        .publish(&env);
    }

    pub fn deployed_version(env: Env) -> String {
        env.storage()
            .persistent()
            .get(&DataKey::ContractVersion)
            .unwrap_or_else(|| String::from_str(&env, VERSION))
    }

    pub fn upgrade_history(env: Env) -> Vec<UpgradeRecord> {
        env.storage()
            .persistent()
            .get(&DataKey::UpgradeHistory)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn mark_upgrade(env: Env, new_version: String) -> Result<(), PathPaymentError> {
        Self::require_admin(&env);
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(PathPaymentError::NotInitialized)?;
        let previous_version = Self::deployed_version(env.clone());
        if previous_version == new_version {
            return Err(PathPaymentError::UpgradeVersionUnchanged);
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

    /// Extend TTL for core storage entries
    pub fn bump_ttl(env: Env) {
        Self::require_admin(&env);
        Self::bump_core_ttl(&env);
    }

    /// Pauses or unpauses the contract (admin-only circuit breaker).
    ///
    /// When paused, all payment operations (`initiate_path_payment`,
    /// `complete_path_payment`, `fail_path_payment`, `withdraw`) are
    /// rejected with `ContractPaused`. Administrative and read-only
    /// functions remain available.
    #[allow(clippy::expect_used)]
    pub fn set_paused(env: Env, paused: bool) -> Result<(), PathPaymentError> {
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
            .ok_or(PathPaymentError::NotInitialized)?;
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

    /// Proposes a new admin for two-step transfer with expiry.
    ///
    /// Only the current admin may call this. The proposed admin must call
    /// `accept_admin_transfer` within `ADMIN_TRANSFER_EXPIRY_LEDGERS` ledgers.
    /// Proposing the current admin returns `SameAdmin`. Replaces any prior
    /// pending proposal and resets the expiry clock.
    pub fn propose_admin_transfer(env: Env, new_admin: Address) -> Result<(), PathPaymentError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(PathPaymentError::NotInitialized)?;
        admin.require_auth();

        if admin == new_admin {
            return Err(PathPaymentError::SameAdmin);
        }

        let record = PendingAdminTransfer {
            proposed: new_admin.clone(),
            expires_after_ledger: env
                .ledger()
                .sequence()
                .saturating_add(ADMIN_TRANSFER_EXPIRY_LEDGERS),
        };
        env.storage()
            .persistent()
            .set(&DataKey::PendingAdmin, &record);
        env.storage().persistent().extend_ttl(
            &DataKey::PendingAdmin,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        AdminTransferProposedEvent {
            current_admin: admin,
            proposed_admin: new_admin,
        }
        .publish(&env);

        Ok(())
    }

    /// Accepts a pending admin transfer.
    ///
    /// Only the proposed admin may call this (no extra argument — the proposed
    /// address is read from storage). Returns `AdminTransferExpired` if the
    /// proposal has passed its expiry ledger.
    pub fn accept_admin_transfer(env: Env) -> Result<(), PathPaymentError> {
        let record: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(PathPaymentError::NoPendingAdminTransfer)?;

        if env.ledger().sequence() > record.expires_after_ledger {
            return Err(PathPaymentError::AdminTransferExpired);
        }

        record.proposed.require_auth();

        let old_admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(PathPaymentError::NotInitialized)?;

        env.storage()
            .persistent()
            .set(&DataKey::Admin, &record.proposed);
        env.storage().persistent().remove(&DataKey::PendingAdmin);
        Self::bump_core_ttl(&env);

        AdminTransferAcceptedEvent {
            old_admin,
            new_admin: record.proposed,
        }
        .publish(&env);

        Ok(())
    }

    /// Cancels a pending admin transfer.
    ///
    /// Only the current admin may call this. Returns `NoPendingAdminTransfer`
    /// when there is no pending proposal to cancel.
    pub fn cancel_admin_transfer(env: Env) -> Result<(), PathPaymentError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(PathPaymentError::NotInitialized)?;
        admin.require_auth();

        let record: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(PathPaymentError::NoPendingAdminTransfer)?;

        env.storage().persistent().remove(&DataKey::PendingAdmin);

        AdminTransferCancelledEvent {
            admin,
            cancelled_admin: record.proposed,
        }
        .publish(&env);

        Ok(())
    }

    /// Returns the pending admin address, or `None` if no transfer is pending or
    /// the proposal has expired.
    pub fn get_pending_admin(env: Env) -> Option<Address> {
        let record: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)?;
        if env.ledger().sequence() > record.expires_after_ledger {
            return None;
        }
        Some(record.proposed)
    }

    /// Initiate a path payment with slippage protection
    ///
    /// # Arguments
    /// * `from` - Source account initiating the payment
    /// * `to` - Destination account receiving the payment
    /// * `source_asset` - Asset to send
    /// * `dest_asset` - Asset to receive
    /// * `source_amount` - Amount of source asset to send
    /// * `dest_min_amount` - Minimum destination amount (slippage protection)
    /// * `maximum_source_amount` - Maximum source amount to protect against slippage
    /// * `path` - Intermediate assets in the path (empty for direct path)
    ///
    /// # Path constraints
    /// The `path` must not contain duplicate addresses. A repeated intermediate
    /// asset does not describe a real conversion route and is rejected with
    /// [`PathPaymentError::InvalidPath`] before any funds are escrowed.
    pub fn initiate_path_payment(
        env: Env,
        from: Address,
        to: Address,
        source_asset: Address,
        dest_asset: Address,
        source_amount: i128,
        dest_min_amount: i128,
        maximum_source_amount: i128,
        path: Vec<Address>,
    ) -> Result<u64, PathPaymentError> {
        Self::require_not_paused(&env)?;
        from.require_auth();
        if from == to {
            return Err(PathPaymentError::SelfPayment);
        }

        // Validate amounts
        if source_amount <= 0 {
            return Err(PathPaymentError::InvalidAmount);
        }
        if dest_min_amount <= 0 {
            return Err(PathPaymentError::InvalidAmount);
        }
        if maximum_source_amount < source_amount {
            return Err(PathPaymentError::SlippageExceeded);
        }

        // Reject duplicate intermediate assets — a repeated address does not
        // represent a real conversion hop and would produce a misleading route.
        for i in 0..path.len() {
            let Some(current_asset) = path.get(i) else {
                return Err(PathPaymentError::InvalidPath);
            };
            for j in (i + 1)..path.len() {
                let Some(next_asset) = path.get(j) else {
                    return Err(PathPaymentError::InvalidPath);
                };
                if current_asset == next_asset {
                    return Err(PathPaymentError::InvalidPath);
                }
            }
        }

        Self::require_unique_ledger(&env, &from)?;

        // Transfer source tokens to contract (escrow)
        let token_client = token::Client::new(&env, &source_asset);
        let contract_addr = env.current_contract_address();

        token_client.transfer(&from, &contract_addr, &source_amount);

        // Increment payment counter
        Self::bump_core_ttl(&env);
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

        // Create payment record
        let record = PathPaymentRecord {
            from: from.clone(),
            to: to.clone(),
            source_asset: source_asset.clone(),
            dest_asset: dest_asset.clone(),
            source_amount,
            dest_min_amount,
            maximum_source_amount,
            actual_dest_amount: None,
            actual_source_amount: None,
            path: path.clone(),
            status: symbol_short!("pending"),
            error_message: None,
            partial_failure: false,
        };

        // Store the payment record in persistent storage for long-term audit trail
        // Issue #1589: Changed from Temporary to Persistent to ensure payment records
        // persist for complete lifecycle and off-chain indexer requirements
        let payment_key = DataKey::Payment(count);
        env.storage().persistent().set(&payment_key, &record);
        env.storage().persistent().extend_ttl(
            &payment_key,
            PAYMENT_TTL_THRESHOLD,
            PAYMENT_TTL_EXTEND_TO,
        );

        // Record when this payment becomes expirable. Stored under its own key so
        // the `PathPaymentRecord` layout stays unchanged for existing payments.
        let expiry_key = DataKey::PaymentExpiry(count);
        env.storage().persistent().set(
            &expiry_key,
            &env.ledger()
                .sequence()
                .saturating_add(PATH_PAYMENT_TIMEOUT_LEDGERS),
        );
        env.storage().persistent().extend_ttl(
            &expiry_key,
            PAYMENT_TTL_THRESHOLD,
            PAYMENT_TTL_EXTEND_TO,
        );

        PathPaymentInitiated {
            payment_id: count,
            from,
            to,
            source_asset,
            dest_asset,
            source_amount,
            dest_min_amount,
        }
        .publish(&env);

        Ok(count)
    }

    /// Complete a path payment after it has been processed off-chain
    ///
    /// This function is called by the backend after executing the path payment
    /// on the Stellar network
    ///
    /// # Slippage protection
    /// A `dest_min_amount` of zero is **not** a valid "no minimum" value: it
    /// would silently disable slippage protection for the receiver, which is
    /// almost never the caller's intent. Positive minimums are enforced at
    /// initiation (`initiate_path_payment` rejects `dest_min_amount <= 0`), and
    /// this function re-checks the invariant defensively before finalizing so a
    /// record can never settle without an active minimum. A record whose stored
    /// `dest_min_amount` is not positive is rejected with
    /// [`PathPaymentError::InvalidAmount`].
    pub fn complete_path_payment(
        env: Env,
        payment_id: u64,
        actual_source_amount: i128,
        actual_dest_amount: i128,
    ) -> Result<(), PathPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_admin(&env);

        let key = DataKey::Payment(payment_id);
        let mut record: PathPaymentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(PathPaymentError::PaymentNotFound)?;

        if record.status != symbol_short!("pending") {
            return Err(PathPaymentError::PaymentNotPending);
        }

        // Validate actual_source_amount is non-negative — a negative value could
        // corrupt downstream settlement accounting.
        if actual_source_amount < 0 {
            return Err(PathPaymentError::InvalidAmount);
        }

        // Defend the slippage-protection invariant: a non-positive stored
        // minimum would disable slippage protection entirely (any
        // actual_dest_amount would pass the check below). Positive minimums are
        // required at initiation; re-check here so a tampered or malformed
        // record can never settle without an active minimum.
        if record.dest_min_amount <= 0 {
            return Err(PathPaymentError::InvalidAmount);
        }

        // Verify slippage protection
        if actual_dest_amount < record.dest_min_amount {
            record.status = symbol_short!("failed");
            record.error_message = Some(String::from_str(&env, "Destination amount below minimum"));
            record.partial_failure = true;
            env.storage().persistent().set(&key, &record);

            PathPaymentFailed {
                payment_id,
                error_code: PathPaymentError::SlippageExceeded as u32,
                error_message: String::from_str(&env, "Slippage exceeded"),
                partial_failure: true,
            }
            .publish(&env);

            return Err(PathPaymentError::SlippageExceeded);
        }

        // Update record
        record.actual_source_amount = Some(actual_source_amount);
        record.actual_dest_amount = Some(actual_dest_amount);
        record.status = symbol_short!("completed");

        env.storage().persistent().set(&key, &record);
        env.storage().persistent().extend_ttl(
            &key,
            PAYMENT_TTL_THRESHOLD,
            PAYMENT_TTL_EXTEND_TO,
        );

        PathPaymentCompleted {
            payment_id,
            actual_source_amount,
            actual_dest_amount,
        }
        .publish(&env);

        Ok(())
    }

    /// Mark a path payment as failed with error details
    pub fn fail_path_payment(
        env: Env,
        payment_id: u64,
        error_code: u32,
        error_message: String,
        partial_failure: bool,
    ) -> Result<(), PathPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_admin(&env);

        let key = DataKey::Payment(payment_id);
        let mut record: PathPaymentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(PathPaymentError::PaymentNotFound)?;

        if record.status != symbol_short!("pending") {
            return Err(PathPaymentError::PaymentNotPending);
        }

        record.status = symbol_short!("failed");
        record.error_message = Some(error_message.clone());
        record.partial_failure = partial_failure;

        env.storage().persistent().set(&key, &record);

        PathPaymentFailed {
            payment_id,
            error_code,
            error_message,
            partial_failure,
        }
        .publish(&env);

        Ok(())
    }

    /// Expires a pending path payment that was never completed or failed (admin only).
    ///
    /// # Rules
    /// - Only `pending` payments can expire. Expiry is one-way: the status becomes
    ///   `expired`, so a second call returns `PaymentNotPending`, and the payment can no
    ///   longer be completed or failed.
    /// - Expiry is allowed only once the ledger sequence is strictly greater than the
    ///   payment's expiry ledger (`initiation ledger + PATH_PAYMENT_TIMEOUT_LEDGERS`).
    ///   Earlier calls return `PaymentNotExpired`. Payments with no recorded expiry
    ///   (initiated before this entrypoint existed) also return `PaymentNotExpired`.
    /// - No funds move here. The escrowed `source_amount` stays in the contract, and the
    ///   admin recovers it with `withdraw` after expiry.
    pub fn expire_path_payment(env: Env, payment_id: u64) -> Result<(), PathPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_admin(&env);

        let key = DataKey::Payment(payment_id);
        let mut record: PathPaymentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(PathPaymentError::PaymentNotFound)?;

        if record.status != symbol_short!("pending") {
            return Err(PathPaymentError::PaymentNotPending);
        }

        let expires_after_ledger: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::PaymentExpiry(payment_id))
            .ok_or(PathPaymentError::PaymentNotExpired)?;
        if env.ledger().sequence() <= expires_after_ledger {
            return Err(PathPaymentError::PaymentNotExpired);
        }

        record.status = symbol_short!("expired");
        record.error_message = Some(String::from_str(&env, "Payment expired before completion"));
        env.storage().persistent().set(&key, &record);
        env.storage().persistent().extend_ttl(
            &key,
            PAYMENT_TTL_THRESHOLD,
            PAYMENT_TTL_EXTEND_TO,
        );

        PathPaymentExpired {
            payment_id,
            from: record.from,
            source_asset: record.source_asset,
            source_amount: record.source_amount,
        }
        .publish(&env);

        Ok(())
    }

    /// Get payment details by ID
    pub fn get_payment(env: Env, payment_id: u64) -> Option<PathPaymentRecord> {
        let key = DataKey::Payment(payment_id);
        let record: Option<PathPaymentRecord> = env.storage().persistent().get(&key);

        if record.is_some() {
            env.storage().persistent().extend_ttl(
                &key,
                PAYMENT_TTL_THRESHOLD,
                PAYMENT_TTL_EXTEND_TO,
            );
        }
        record
    }

    /// Get total payment count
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

    pub fn get_last_payment_ledger(env: Env, sender: Address) -> u32 {
        env.storage()
            .persistent()
            .get(&DataKey::LastPaymentLedger(sender))
            .unwrap_or(0)
    }

    /// Admin-only function to withdraw tokens (for refunds)
    ///
    /// # Failure behavior
    /// The underlying `token::Client::transfer` will panic (revert the entire call)
    /// if the transfer fails — e.g. the recipient lacks a trustline for the asset
    /// or the contract has insufficient balance. Because a Soroban panic reverts
    /// all state changes, the contract's escrow balances remain consistent even
    /// when a withdrawal attempt fails.
    #[allow(clippy::expect_used)]
    pub fn withdraw(
        env: Env,
        asset: Address,
        amount: i128,
        to: Address,
    ) -> Result<(), PathPaymentError> {
        Self::require_not_paused(&env)?;
        Self::require_admin(&env);

        if amount <= 0 {
            return Err(PathPaymentError::InvalidAmount);
        }

        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&env.current_contract_address(), &to, &amount);

        WithdrawEvent { asset, amount, to }.publish(&env);

        Ok(())
    }

    /// Require admin authorization
    #[allow(clippy::expect_used)]
    fn require_admin(env: &Env) {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .expect("Admin not set; contract may not be initialized");
        env.storage().persistent().extend_ttl(
            &DataKey::Admin,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        admin.require_auth();
    }

    /// Returns `ContractPaused` if the circuit breaker is engaged.
    fn require_not_paused(env: &Env) -> Result<(), PathPaymentError> {
        if env
            .storage()
            .persistent()
            .get(&DataKey::Paused)
            .unwrap_or(false)
        {
            return Err(PathPaymentError::ContractPaused);
        }
        Ok(())
    }

    fn require_unique_ledger(env: &Env, sender: &Address) -> Result<(), PathPaymentError> {
        let current_ledger = env.ledger().sequence();
        let key = DataKey::LastPaymentLedger(sender.clone());
        let last_ledger: u32 = env.storage().persistent().get(&key).unwrap_or(0);
        if last_ledger == current_ledger && current_ledger != 0 {
            return Err(PathPaymentError::LedgerReplayDetected);
        }
        env.storage().persistent().set(&key, &current_ledger);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        Ok(())
    }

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
    /// Advances the stored `StateVersion` to `to_version`.  Requires admin
    /// auth.  Downgrades are rejected; exceeding the compiled constant panics
    /// to surface a deploy mismatch before any state is written.
    pub fn migrate(env: Env, to_version: u32) -> Result<(), PathPaymentError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(PathPaymentError::NotInitialized)?;
        admin.require_auth();
        let current: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::StateVersion)
            .unwrap_or(0);
        if to_version <= current {
            return Err(PathPaymentError::UpgradeVersionUnchanged);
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

    /// Extend TTL for core storage entries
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
}

mod test;

#[cfg(test)]
mod test_upgrade;

#[cfg(test)]
mod test_expiry;

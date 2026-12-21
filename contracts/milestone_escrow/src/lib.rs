//! Milestone-gated token escrow with verifier approval and partial releases.
#![no_std]
#![allow(clippy::too_many_arguments)]
use soroban_sdk::{
    Address, Env, String, Vec, contract, contracterror, contractevent, contractimpl, contracttype,
    token,
};

mod errors;

const PERSISTENT_TTL_THRESHOLD: u32 = 20_000;
const PERSISTENT_TTL_EXTEND_TO: u32 = 120_000;
const STATE_VERSION: u32 = 1;
/// Ledgers a pending admin-transfer proposal is valid for (~1 day at 5 s/ledger).
pub const ADMIN_TRANSFER_EXPIRY_LEDGERS: u32 = 17_280;

/// Stored under [`DataKey::PendingAdmin`] for two-step admin transfer with expiry.
#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct PendingAdminTransfer {
    pub proposed: Address,
    pub expires_after_ledger: u32,
}
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Maximum number of milestones allowed per escrow to bound batch release and cancellation costs.
pub const MAX_MILESTONES: u32 = 50;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum ContractError {
    AlreadyInitialized = errors::ERR_ALREADY_INITIALIZED,
    NotInitialized = errors::ERR_NOT_INITIALIZED,
    Unauthorized = errors::ERR_UNAUTHORIZED,
    InvalidAmount = 4,
    EscrowNotFound = 5,
    EscrowInactive = 6,
    MilestoneNotFound = 7,
    MilestoneAlreadyApproved = 8,
    MilestoneNotApproved = 9,
    InvalidMilestones = 10,
    ContractPaused = 11,
    LedgerReplayDetected = 12,
    SameAdmin = 13,
    NotVerifier = 14,
    InsufficientFunds = 15,
    InsufficientEscrowBalance = 16,
    NotProposedAdmin = 17,
    NoPendingAdminTransfer = 18,
    /// Pending admin transfer proposal has passed its expiry ledger.
    AdminTransferExpired = 19,
    /// `mark_upgrade` was called with the version that is already recorded.
    UpgradeVersionUnchanged = 20,
}

/// One entry in the on-chain upgrade audit trail written by `mark_upgrade`.
#[derive(Clone, Debug, PartialEq, Eq)]
#[contracttype]
pub struct UpgradeRecord {
    pub admin: Address,
    pub previous_version: String,
    pub new_version: String,
    pub ledger_sequence: u32,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum MilestoneStatus {
    Pending,
    Approved,
    Released,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Milestone {
    pub description: String,
    pub amount: i128,
    pub status: MilestoneStatus,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct EscrowRecord {
    pub sender: Address,
    pub beneficiary: Address,
    pub verifier: Address,
    pub token: Address,
    pub milestones: Vec<Milestone>,
    pub total_amount: i128,
    pub released_amount: i128,
    pub is_active: bool,
    pub created_at: u64,
}

#[contracttype]
pub enum DataKey {
    Admin,
    Escrow(u64),
    EscrowCount,
    LastReleaseLedger(u64),
    LastCancelLedger(u64),
    LastApproveLedger(u64),
    Paused,
    StateVersion,
    PendingAdmin,
    /// Version recorded by the most recent `mark_upgrade` call.
    ContractVersion,
    /// Append-only list of `UpgradeRecord`s written by `mark_upgrade`.
    UpgradeHistory,
}

#[contractevent]
pub struct ContractUpgradedEvent {
    pub admin: Address,
    pub previous_version: String,
    pub new_version: String,
    pub ledger_sequence: u32,
}

#[contractevent]
pub struct EscrowCreatedEvent {
    #[topic]
    pub escrow_id: u64,
    pub sender: Address,
    pub beneficiary: Address,
    pub verifier: Address,
    pub token: Address,
    pub total_amount: i128,
    pub milestone_count: u32,
}

#[contractevent]
pub struct MilestoneApprovedEvent {
    #[topic]
    pub escrow_id: u64,
    pub milestone_index: u32,
    pub amount: i128,
    pub verifier: Address,
}

#[contractevent]
pub struct MilestoneReleasedEvent {
    #[topic]
    pub escrow_id: u64,
    pub milestone_index: u32,
    pub amount: i128,
    pub beneficiary: Address,
}

#[contractevent]
pub struct MilestonesBatchReleasedEvent {
    #[topic]
    pub escrow_id: u64,
    pub milestone_count: u32,
    pub total_amount: i128,
    pub beneficiary: Address,
}

#[contractevent]
pub struct EscrowCancelledEvent {
    #[topic]
    pub escrow_id: u64,
    pub sender: Address,
    pub recovered_amount: i128,
    pub released_amount: i128,
}

#[contractevent]
pub struct AdminTransferProposedEvent {
    pub current_admin: Address,
    pub proposed_admin: Address,
}

#[contractevent]
pub struct AdminTransferAcceptedEvent {
    pub old_admin: Address,
    pub new_admin: Address,
}

#[contractevent]
pub struct AdminTransferCancelledEvent {
    pub admin: Address,
    pub cancelled_admin: Address,
}

#[contractevent]
pub struct ContractStatusChangedEvent {
    pub paused: bool,
    pub admin: Address,
}

#[contract]
pub struct MilestoneEscrowContract;

#[contractimpl]
impl MilestoneEscrowContract {
    pub fn name(env: Env) -> String {
        String::from_str(&env, env!("CARGO_PKG_NAME"))
    }

    pub fn version(env: Env) -> String {
        String::from_str(&env, VERSION)
    }

    /// Returns the deployed contract version (canonical getter).
    pub fn deployed_version(env: Env) -> String {
        String::from_str(&env, VERSION)
    }

    pub fn author(env: Env) -> String {
        String::from_str(&env, env!("CARGO_PKG_AUTHORS"))
    }

    pub fn initialize(env: Env, admin: Address) -> Result<(), ContractError> {
        if env.storage().persistent().has(&DataKey::Admin) {
            return Err(ContractError::AlreadyInitialized);
        }
        Self::check_state_version(&env);

        env.storage().persistent().set(&DataKey::Admin, &admin);
        env.storage().persistent().set(&DataKey::EscrowCount, &0u64);
        env.storage().persistent().extend_ttl(
            &DataKey::Admin,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        env.storage().persistent().extend_ttl(
            &DataKey::EscrowCount,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        Ok(())
    }

    pub fn set_admin(env: Env, new_admin: Address) -> Result<(), ContractError> {
        Self::require_not_paused(&env)?;

        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        env.storage().persistent().extend_ttl(
            &DataKey::Admin,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        if admin == new_admin {
            return Err(ContractError::SameAdmin);
        }

        env.storage().persistent().set(&DataKey::Admin, &new_admin);
        Self::bump_core_ttl(&env);
        Ok(())
    }

    pub fn get_admin(env: Env) -> Result<Address, ContractError> {
        env.storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)
    }

    pub fn propose_admin_transfer(env: Env, proposed_admin: Address) -> Result<(), ContractError> {
        Self::require_not_paused(&env)?;

        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        if admin == proposed_admin {
            return Err(ContractError::SameAdmin);
        }

        let record = PendingAdminTransfer {
            proposed: proposed_admin.clone(),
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
            proposed_admin,
        }
        .publish(&env);
        Ok(())
    }

    pub fn accept_admin_transfer(env: Env) -> Result<(), ContractError> {
        Self::require_not_paused(&env)?;

        let record: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(ContractError::NoPendingAdminTransfer)?;

        if env.ledger().sequence() > record.expires_after_ledger {
            return Err(ContractError::AdminTransferExpired);
        }

        record.proposed.require_auth();

        let old_admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;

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

    pub fn cancel_admin_transfer(env: Env) -> Result<(), ContractError> {
        Self::require_not_paused(&env)?;

        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        let record: PendingAdminTransfer = env
            .storage()
            .persistent()
            .get(&DataKey::PendingAdmin)
            .ok_or(ContractError::NoPendingAdminTransfer)?;

        env.storage().persistent().remove(&DataKey::PendingAdmin);

        AdminTransferCancelledEvent {
            admin,
            cancelled_admin: record.proposed,
        }
        .publish(&env);
        Ok(())
    }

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

    pub fn set_paused(env: Env, paused: bool) -> Result<(), ContractError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        env.storage().instance().set(&DataKey::Paused, &paused);

        ContractStatusChangedEvent { paused, admin }.publish(&env);
        Ok(())
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    pub fn bump_ttl(env: Env) -> Result<(), ContractError> {
        Self::require_not_paused(&env)?;

        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();
        Self::bump_core_ttl(&env);
        Ok(())
    }

    /// Returns the version recorded by the latest `mark_upgrade`, or the compiled
    /// `VERSION` when no upgrade has been recorded yet.
    pub fn deployed_version(env: Env) -> String {
        env.storage()
            .persistent()
            .get(&DataKey::ContractVersion)
            .unwrap_or_else(|| String::from_str(&env, VERSION))
    }

    /// Returns every upgrade recorded by `mark_upgrade`, oldest first.
    pub fn upgrade_history(env: Env) -> Vec<UpgradeRecord> {
        env.storage()
            .persistent()
            .get(&DataKey::UpgradeHistory)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Records a WASM upgrade in the on-chain audit trail and emits `ContractUpgradedEvent`.
    ///
    /// This only records the version change; it does not replace the contract WASM.
    /// Call it after the new WASM is installed, following the deployment runbook.
    ///
    /// # Authorization
    /// Admin-only: the stored admin must authorize the call. `new_version` must differ
    /// from the currently deployed version, otherwise `UpgradeVersionUnchanged` is returned.
    ///
    /// # Upgrade procedure
    /// 1. Bump `version` in `Cargo.toml` and build the new WASM.
    /// 2. Install the new WASM using the deployment runbook.
    /// 3. Call `mark_upgrade` with the new version and confirm the emitted event.
    /// 4. Verify `upgrade_history` shows the expected entry.
    pub fn mark_upgrade(env: Env, new_version: String) -> Result<(), ContractError> {
        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        let previous_version = Self::deployed_version(env.clone());
        if previous_version == new_version {
            return Err(ContractError::UpgradeVersionUnchanged);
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
            .extend_ttl(
                &DataKey::ContractVersion,
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_EXTEND_TO,
            );
        env.storage()
            .persistent()
            .set(&DataKey::UpgradeHistory, &history);
        env.storage().persistent().extend_ttl(
            &DataKey::UpgradeHistory,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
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

    /// Escrows `total_amount` from `sender` and creates a new milestone escrow record.
    ///
    /// ### Token Handling (Issue #2082)
    /// - Failed `token::Client::transfer` calls abort atomically, leaving state unchanged.
    /// - `release_milestone`, `release_milestones_batch`, and `cancel_escrow` update state before transferring.
    /// - Assumes standard SEP-41 1:1 transfers; fee-on-transfer tokens are not supported.
    pub fn create_escrow(
        e: Env,
        sender: Address,
        beneficiary: Address,
        verifier: Address,
        token: Address,
        milestones: Vec<Milestone>,
    ) -> Result<u64, ContractError> {
        Self::require_not_paused(&e)?;

        sender.require_auth();

        if milestones.is_empty() || milestones.len() > MAX_MILESTONES {
            return Err(ContractError::InvalidMilestones);
        }

        let mut total_amount: i128 = 0;
        for i in 0..milestones.len() {
            let m = milestones.get(i).ok_or(ContractError::MilestoneNotFound)?;
            if m.amount <= 0 {
                return Err(ContractError::InvalidAmount);
            }
            total_amount = total_amount
                .checked_add(m.amount)
                .ok_or(ContractError::InvalidAmount)?;
        }

        let mut escrow_count: u64 = e
            .storage()
            .persistent()
            .get(&DataKey::EscrowCount)
            .unwrap_or(0);
        escrow_count = escrow_count
            .checked_add(1)
            .ok_or(ContractError::InvalidAmount)?;

        let escrow_id = escrow_count;
        e.storage()
            .persistent()
            .set(&DataKey::EscrowCount, &escrow_count);
        e.storage().persistent().extend_ttl(
            &DataKey::EscrowCount,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        let token_client = token::Client::new(&e, &token);
        token_client.transfer(&sender, e.current_contract_address(), &total_amount);

        let record = EscrowRecord {
            sender: sender.clone(),
            beneficiary: beneficiary.clone(),
            verifier: verifier.clone(),
            token: token.clone(),
            milestones: milestones.clone(),
            total_amount,
            released_amount: 0,
            is_active: true,
            created_at: e.ledger().timestamp(),
        };

        e.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);
        Self::bump_escrow_ttl(&e, escrow_id);

        EscrowCreatedEvent {
            escrow_id,
            sender,
            beneficiary,
            verifier,
            token,
            total_amount,
            milestone_count: milestones.len(),
        }
        .publish(&e);

        Ok(escrow_id)
    }

    pub fn approve_milestone(
        e: Env,
        escrow_id: u64,
        milestone_index: u32,
    ) -> Result<(), ContractError> {
        Self::require_not_paused(&e)?;

        let mut record: EscrowRecord = e
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(ContractError::EscrowNotFound)?;

        record.verifier.require_auth();

        if !record.is_active {
            return Err(ContractError::EscrowInactive);
        }

        Self::require_unique_ledger(&e, &DataKey::LastApproveLedger(escrow_id))?;

        let mut milestone = record
            .milestones
            .get(milestone_index)
            .ok_or(ContractError::MilestoneNotFound)?;

        match milestone.status {
            MilestoneStatus::Pending => {}
            MilestoneStatus::Approved | MilestoneStatus::Released => {
                return Err(ContractError::MilestoneAlreadyApproved);
            }
        }

        milestone.status = MilestoneStatus::Approved;
        record.milestones.set(milestone_index, milestone.clone());

        e.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);
        Self::bump_escrow_ttl(&e, escrow_id);

        MilestoneApprovedEvent {
            escrow_id,
            milestone_index,
            amount: milestone.amount,
            verifier: record.verifier,
        }
        .publish(&e);

        Ok(())
    }

    /// Release funds for an approved milestone.
    ///
    /// Soroban executes each transaction atomically within a single thread, so
    /// two concurrent releases for the *same* escrow cannot interleave within a
    /// single execution.  However, we defensively re-derive the remaining
    /// balance from milestone state before transferring so that future changes
    /// (e.g. batched or cross-contract calls) cannot cause a double-spend.
    ///
    /// Optimized for resource efficiency: when releasing multiple milestones,
    /// use `release_milestones_batch` to reduce storage operations cost.
    pub fn release_milestone(
        e: Env,
        escrow_id: u64,
        milestone_index: u32,
    ) -> Result<(), ContractError> {
        Self::require_not_paused(&e)?;

        let mut record: EscrowRecord = e
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(ContractError::EscrowNotFound)?;

        record.beneficiary.require_auth();

        if !record.is_active {
            return Err(ContractError::EscrowInactive);
        }

        Self::require_unique_ledger(&e, &DataKey::LastReleaseLedger(escrow_id))?;

        let mut milestone = record
            .milestones
            .get(milestone_index)
            .ok_or(ContractError::MilestoneNotFound)?;

        if !matches!(milestone.status, MilestoneStatus::Approved) {
            return if matches!(milestone.status, MilestoneStatus::Pending) {
                Err(ContractError::MilestoneNotApproved)
            } else {
                Err(ContractError::MilestoneAlreadyApproved)
            };
        }

        // Invariant: re-derive remaining balance from milestone state so that
        // concurrent or cross-contract callers cannot double-spend.
        let remaining_from_state = record
            .total_amount
            .checked_sub(record.released_amount)
            .ok_or(ContractError::InvalidAmount)?;
        if remaining_from_state < milestone.amount {
            return Err(ContractError::InsufficientEscrowBalance);
        }

        let contract_balance =
            token::Client::new(&e, &record.token).balance(&e.current_contract_address());
        if contract_balance < milestone.amount {
            return Err(ContractError::InsufficientEscrowBalance);
        }

        milestone.status = MilestoneStatus::Released;
        record.milestones.set(milestone_index, milestone.clone());

        record.released_amount = record
            .released_amount
            .checked_add(milestone.amount)
            .ok_or(ContractError::InvalidAmount)?;

        if record.released_amount >= record.total_amount {
            record.is_active = false;
        }

        e.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);
        Self::bump_escrow_ttl(&e, escrow_id);

        token::Client::new(&e, &record.token).transfer(
            &e.current_contract_address(),
            &record.beneficiary,
            &milestone.amount,
        );

        MilestoneReleasedEvent {
            escrow_id,
            milestone_index,
            amount: milestone.amount,
            beneficiary: record.beneficiary,
        }
        .publish(&e);

        Ok(())
    }

    /// Release multiple approved milestones in a single transaction for reduced resource cost.
    /// This is optimized for escrows with many milestones where sequential single releases
    /// would incur high cumulative storage access fees.
    ///
    /// # Arguments
    /// * `escrow_id` - The escrow ID
    /// * `milestone_indices` - Vec of milestone indices to release (must be sorted for optimization)
    pub fn release_milestones_batch(
        e: Env,
        escrow_id: u64,
        milestone_indices: Vec<u32>,
    ) -> Result<(), ContractError> {
        Self::require_not_paused(&e)?;

        if milestone_indices.is_empty() {
            return Err(ContractError::InvalidMilestones);
        }

        let mut record: EscrowRecord = e
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(ContractError::EscrowNotFound)?;

        record.beneficiary.require_auth();

        if !record.is_active {
            return Err(ContractError::EscrowInactive);
        }

        Self::require_unique_ledger(&e, &DataKey::LastReleaseLedger(escrow_id))?;

        let mut total_to_release: i128 = 0;
        let token_client = token::Client::new(&e, &record.token);

        for milestone_index in milestone_indices.iter() {
            let mut milestone = record
                .milestones
                .get(milestone_index)
                .ok_or(ContractError::MilestoneNotFound)?;

            if !matches!(milestone.status, MilestoneStatus::Approved) {
                return if matches!(milestone.status, MilestoneStatus::Pending) {
                    Err(ContractError::MilestoneNotApproved)
                } else {
                    Err(ContractError::MilestoneAlreadyApproved)
                };
            }

            total_to_release = total_to_release
                .checked_add(milestone.amount)
                .ok_or(ContractError::InvalidAmount)?;

            milestone.status = MilestoneStatus::Released;
            record.milestones.set(milestone_index, milestone.clone());
        }

        let remaining_from_state = record
            .total_amount
            .checked_sub(record.released_amount)
            .ok_or(ContractError::InvalidAmount)?;
        if remaining_from_state < total_to_release {
            return Err(ContractError::InsufficientEscrowBalance);
        }

        let contract_balance = token_client.balance(&e.current_contract_address());
        if contract_balance < total_to_release {
            return Err(ContractError::InsufficientEscrowBalance);
        }

        record.released_amount = record
            .released_amount
            .checked_add(total_to_release)
            .ok_or(ContractError::InvalidAmount)?;

        if record.released_amount >= record.total_amount {
            record.is_active = false;
        }

        e.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);
        Self::bump_escrow_ttl(&e, escrow_id);

        token_client.transfer(
            &e.current_contract_address(),
            &record.beneficiary,
            &total_to_release,
        );

        MilestonesBatchReleasedEvent {
            escrow_id,
            milestone_count: milestone_indices.len() as u32,
            total_amount: total_to_release,
            beneficiary: record.beneficiary.clone(),
        }
        .publish(&e);

        Ok(())
    }

    pub fn cancel_escrow(e: Env, escrow_id: u64) -> Result<(), ContractError> {
        Self::require_not_paused(&e)?;

        let mut record: EscrowRecord = e
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(ContractError::EscrowNotFound)?;

        record.sender.require_auth();

        if !record.is_active {
            return Err(ContractError::EscrowInactive);
        }

        Self::require_unique_ledger(&e, &DataKey::LastCancelLedger(escrow_id))?;

        let mut unreleased_amount: i128 = 0;
        for i in 0..record.milestones.len() {
            let m = record
                .milestones
                .get(i)
                .ok_or(ContractError::MilestoneNotFound)?;
            match m.status {
                MilestoneStatus::Released => {}
                MilestoneStatus::Pending | MilestoneStatus::Approved => {
                    unreleased_amount = unreleased_amount
                        .checked_add(m.amount)
                        .ok_or(ContractError::InvalidAmount)?;
                }
            }
        }

        record.is_active = false;
        e.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);
        Self::bump_escrow_ttl(&e, escrow_id);

        if unreleased_amount > 0 {
            let contract_balance =
                token::Client::new(&e, &record.token).balance(&e.current_contract_address());
            let recoverable = if unreleased_amount < contract_balance {
                unreleased_amount
            } else {
                contract_balance
            };
            if recoverable > 0 {
                token::Client::new(&e, &record.token).transfer(
                    &e.current_contract_address(),
                    &record.sender,
                    &recoverable,
                );
            }
        }

        EscrowCancelledEvent {
            escrow_id,
            sender: record.sender,
            recovered_amount: unreleased_amount,
            released_amount: record.released_amount,
        }
        .publish(&e);

        Ok(())
    }

    pub fn get_escrow(e: Env, escrow_id: u64) -> Result<EscrowRecord, ContractError> {
        e.storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(ContractError::EscrowNotFound)
    }

    pub fn get_escrow_count(env: Env) -> u64 {
        env.storage()
            .persistent()
            .get(&DataKey::EscrowCount)
            .unwrap_or(0)
    }

    pub fn get_releasable_amount(e: Env, escrow_id: u64) -> Result<i128, ContractError> {
        let record: EscrowRecord = e
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(ContractError::EscrowNotFound)?;

        let mut total_approved: i128 = 0;
        for i in 0..record.milestones.len() {
            let m = record
                .milestones
                .get(i)
                .ok_or(ContractError::MilestoneNotFound)?;
            if matches!(m.status, MilestoneStatus::Approved) {
                total_approved = total_approved
                    .checked_add(m.amount)
                    .ok_or(ContractError::InvalidAmount)?;
            }
        }
        Ok(total_approved)
    }

    fn require_not_paused(env: &Env) -> Result<(), ContractError> {
        let paused: bool = env
            .storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false);
        if paused {
            return Err(ContractError::ContractPaused);
        }
        Ok(())
    }

    fn require_unique_ledger(e: &Env, key: &DataKey) -> Result<(), ContractError> {
        let current_ledger = e.ledger().sequence();
        let last_ledger: u32 = e.storage().persistent().get(key).unwrap_or(0);
        if last_ledger == current_ledger && current_ledger != 0 {
            return Err(ContractError::LedgerReplayDetected);
        }
        e.storage().persistent().set(key, &current_ledger);
        e.storage().persistent().extend_ttl(
            key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
        Ok(())
    }

    fn bump_core_ttl(e: &Env) {
        for key in [&DataKey::Admin, &DataKey::EscrowCount] {
            if e.storage().persistent().has(key) {
                e.storage().persistent().extend_ttl(
                    key,
                    PERSISTENT_TTL_THRESHOLD,
                    PERSISTENT_TTL_EXTEND_TO,
                );
            }
        }
    }

    fn bump_escrow_ttl(e: &Env, escrow_id: u64) {
        let key = DataKey::Escrow(escrow_id);
        if e.storage().persistent().has(&key) {
            e.storage().persistent().extend_ttl(
                &key,
                PERSISTENT_TTL_THRESHOLD,
                PERSISTENT_TTL_EXTEND_TO,
            );
        }
    }

    fn check_state_version(env: &Env) {
        let key = DataKey::StateVersion;
        let version: u32 = env.storage().persistent().get(&key).unwrap_or(0);
        if version < STATE_VERSION {
            env.storage().persistent().set(&key, &STATE_VERSION);
        }
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );
    }

    /// Admin-only state migration entrypoint (Issue #1755).
    ///
    /// Advances `StateVersion` to `to_version`. Rejects downgrades, no-ops,
    /// and targets exceeding the compiled constant.
    pub fn migrate(env: Env, to_version: u32) -> Result<(), ContractError> {
        Self::require_not_paused(&env)?;

        let admin: Address = env
            .storage()
            .persistent()
            .get(&DataKey::Admin)
            .ok_or(ContractError::NotInitialized)?;
        admin.require_auth();

        let current: u32 = env
            .storage()
            .persistent()
            .get(&DataKey::StateVersion)
            .unwrap_or(0);

        if to_version <= current {
            return Err(ContractError::Unauthorized);
        }

        assert!(
            to_version <= STATE_VERSION,
            "migrate: to_version exceeds compiled STATE_VERSION"
        );

        let key = DataKey::StateVersion;
        env.storage().persistent().set(&key, &to_version);
        env.storage().persistent().extend_ttl(
            &key,
            PERSISTENT_TTL_THRESHOLD,
            PERSISTENT_TTL_EXTEND_TO,
        );

        Ok(())
    }
}

#[cfg(test)]
mod test;

#[cfg(test)]
mod test_admin_transfer;

#[cfg(test)]
mod test_upgrade;

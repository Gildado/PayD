//! Tests backing the "Invariants" table in `contracts/cross_asset_payment/README.md`.

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};

const MIN_AMOUNT: i128 = 10_000;
const MAX_AMOUNT: i128 = 50_000_000_000_000;

struct Setup {
    env: Env,
    admin: Address,
    sender: Address,
    asset: Address,
    contract: Address,
    client: CrossAssetPaymentContractClient<'static>,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|ledger| {
            ledger.sequence_number = 100;
            // Keep entries alive past the payment timeout.
            ledger.min_persistent_entry_ttl = 200_000;
            ledger.max_entry_ttl = 2_000_000;
        });

        let admin = Address::generate(&env);
        let sender = Address::generate(&env);
        let asset = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        token::StellarAssetClient::new(&env, &asset).mint(&sender, &(MAX_AMOUNT * 2));

        let contract = env.register(CrossAssetPaymentContract, ());
        let client = CrossAssetPaymentContractClient::new(&env, &contract);
        client.init(&admin);

        Self {
            env,
            admin,
            sender,
            asset,
            contract,
            client,
        }
    }

    fn try_pay(&self, amount: i128) -> Result<u64, CrossAssetPaymentError> {
        let text = |value: &str| String::from_str(&self.env, value);
        match self.client.try_initiate_payment(
            &self.sender,
            &amount,
            &self.asset,
            &text("worker-1"),
            &text("ARS"),
            &text("anchor-1"),
        ) {
            Ok(id) => Ok(id.unwrap()),
            Err(error) => Err(error.unwrap()),
        }
    }

    /// Initiates a payment in a fresh ledger.
    fn pay(&self, amount: i128) -> u64 {
        self.env.ledger().with_mut(|l| l.sequence_number += 1);
        self.try_pay(amount).unwrap()
    }

    fn balance(&self, account: &Address) -> i128 {
        token::Client::new(&self.env, &self.asset).balance(account)
    }

    /// Sum of the amounts of every payment that has not been settled.
    fn open_liabilities(&self) -> i128 {
        (1..=self.client.get_payment_count())
            .map(|id| self.client.get_payment(&id).unwrap())
            .filter(|p| {
                p.status == symbol_short!("pending") || p.status == symbol_short!("process")
            })
            .map(|p| p.amount)
            .sum()
    }

    fn expire(&self, payment_id: u64) {
        let deadline = self
            .client
            .get_payment(&payment_id)
            .unwrap()
            .expires_after_ledger;
        self.env.ledger().set_sequence_number(deadline + 1);
        self.client.expire_payment(&self.admin, &payment_id);
    }
}

#[test]
fn test_invariant_escrow_equals_open_liabilities() {
    let s = Setup::new();
    let recipient = Address::generate(&s.env);
    let total = s.balance(&s.sender);
    let check = || {
        assert_eq!(s.balance(&s.contract), s.open_liabilities());
        let held = s.balance(&s.sender) + s.balance(&s.contract) + s.balance(&recipient);
        assert_eq!(held, total, "funds must be conserved");
    };

    let completed = s.pay(10_000);
    check();
    let failed = s.pay(20_000);
    check();
    let expired = s.pay(30_000);
    check();

    s.client
        .update_status(&completed, &symbol_short!("process"));
    check();
    s.client.complete_payment(&s.admin, &completed, &recipient);
    check();
    assert_eq!(s.balance(&recipient), 10_000);
    s.client.fail_payment(&s.admin, &failed);
    check();
    s.expire(expired);
    check();

    assert_eq!(s.balance(&s.contract), 0);
    assert_eq!(s.balance(&s.sender), total - 10_000);
}

#[test]
fn test_invariant_payment_settles_at_most_once() {
    let s = Setup::new();
    let recipient = Address::generate(&s.env);
    let completed = s.pay(MIN_AMOUNT);
    let failed = s.pay(MIN_AMOUNT);
    let expired = s.pay(MIN_AMOUNT);
    // Keeps enough in escrow that a second payout would be affordable.
    s.pay(MIN_AMOUNT * 10);

    s.client.complete_payment(&s.admin, &completed, &recipient);
    s.client.fail_payment(&s.admin, &failed);
    s.expire(expired);
    let escrow = s.balance(&s.contract);

    for id in [completed, failed, expired] {
        let closed = Err(Ok(CrossAssetPaymentError::PaymentNotPending));
        assert_eq!(
            s.client.try_complete_payment(&s.admin, &id, &recipient),
            closed
        );
        assert_eq!(s.client.try_fail_payment(&s.admin, &id), closed);
        assert_eq!(s.client.try_expire_payment(&s.admin, &id), closed);
        assert_eq!(
            s.client.try_update_status(&id, &symbol_short!("process")),
            Err(Ok(CrossAssetPaymentError::InvalidStatusTransition))
        );
    }
    assert_eq!(s.balance(&s.contract), escrow);
}

#[test]
fn test_invariant_expiry_only_after_deadline() {
    let s = Setup::new();
    let id = s.pay(MIN_AMOUNT);
    let deadline = s.client.get_payment(&id).unwrap().expires_after_ledger;

    s.env.ledger().set_sequence_number(deadline);
    assert_eq!(
        s.client.try_expire_payment(&s.admin, &id),
        Err(Ok(CrossAssetPaymentError::PaymentNotExpired))
    );
    s.env.ledger().set_sequence_number(deadline + 1);
    s.client.expire_payment(&s.admin, &id);
    assert_eq!(s.balance(&s.contract), 0);
}

#[test]
fn test_invariant_amount_bounds() {
    let s = Setup::new();
    for amount in [i128::MIN, -1, 0, MIN_AMOUNT - 1, MAX_AMOUNT + 1, i128::MAX] {
        assert_eq!(
            s.try_pay(amount),
            Err(CrossAssetPaymentError::InvalidAmount)
        );
    }
    s.pay(MIN_AMOUNT);
    s.pay(MAX_AMOUNT);
}

#[test]
fn test_invariant_one_payment_per_sender_per_ledger() {
    let s = Setup::new();
    s.pay(MIN_AMOUNT);
    assert_eq!(
        s.try_pay(MIN_AMOUNT),
        Err(CrossAssetPaymentError::LedgerReplayDetected)
    );
    assert_eq!(s.client.get_payment_count(), 1);
    assert_eq!(s.balance(&s.contract), MIN_AMOUNT);
    s.pay(MIN_AMOUNT);
}

#[test]
fn test_invariant_pause_blocks_all_payment_operations() {
    let s = Setup::new();
    let recipient = Address::generate(&s.env);
    let id = s.pay(MIN_AMOUNT);
    s.env.ledger().with_mut(|l| l.sequence_number += 1);
    s.client.set_paused(&true);

    let paused = Err(Ok(CrossAssetPaymentError::ContractPaused));
    assert_eq!(
        s.try_pay(MIN_AMOUNT),
        Err(CrossAssetPaymentError::ContractPaused)
    );
    assert_eq!(
        s.client.try_update_status(&id, &symbol_short!("process")),
        paused
    );
    assert_eq!(
        s.client.try_complete_payment(&s.admin, &id, &recipient),
        paused
    );
    assert_eq!(s.client.try_fail_payment(&s.admin, &id), paused);
    assert_eq!(s.client.try_expire_payment(&s.admin, &id), paused);
    assert_eq!(s.balance(&s.contract), MIN_AMOUNT);

    s.client.set_paused(&false);
    s.client.fail_payment(&s.admin, &id);
}

#[test]
fn test_invariant_admin_entrypoints_require_admin_auth() {
    let s = Setup::new();
    let other = Address::generate(&s.env);
    let id = s.pay(MIN_AMOUNT);

    // Authenticated, but not the stored admin.
    let mismatch = Err(Ok(CrossAssetPaymentError::AdminMismatch));
    assert_eq!(s.client.try_complete_payment(&other, &id, &other), mismatch);
    assert_eq!(s.client.try_fail_payment(&other, &id), mismatch);
    assert_eq!(s.client.try_expire_payment(&other, &id), mismatch);

    // The right address, but without its signature.
    s.client.propose_admin_transfer(&other);
    s.env.mock_auths(&[]);
    assert!(
        s.client
            .try_complete_payment(&s.admin, &id, &other)
            .is_err()
    );
    assert!(s.client.try_fail_payment(&s.admin, &id).is_err());
    assert!(s.client.try_expire_payment(&s.admin, &id).is_err());
    assert!(
        s.client
            .try_update_status(&id, &symbol_short!("process"))
            .is_err()
    );
    assert!(s.client.try_set_paused(&true).is_err());
    assert!(s.client.try_bump_ttl().is_err());
    assert!(
        s.client
            .try_mark_upgrade(&String::from_str(&s.env, "9.9.9"))
            .is_err()
    );
    assert!(s.client.try_propose_admin_transfer(&s.sender).is_err());
    assert!(s.client.try_cancel_admin_transfer().is_err());
    assert!(s.client.try_accept_admin_transfer().is_err());

    assert!(!s.client.is_paused());
    assert_eq!(s.client.get_pending_admin(), Some(other));
    assert_eq!(
        s.client.get_payment(&id).unwrap().status,
        symbol_short!("pending")
    );
    assert_eq!(s.balance(&s.contract), MIN_AMOUNT);
}

#[test]
fn test_invariant_initiate_requires_sender_auth() {
    let s = Setup::new();
    s.env.mock_auths(&[]);
    let text = String::from_str(&s.env, "x");
    let route = String::from_str(&s.env, "y");
    assert!(
        s.client
            .try_initiate_payment(&s.sender, &MIN_AMOUNT, &s.asset, &text, &route, &text)
            .is_err()
    );
    assert_eq!(s.client.get_payment_count(), 0);
    assert_eq!(s.balance(&s.contract), 0);
}

#[test]
fn test_invariant_old_admin_loses_control_after_transfer() {
    let s = Setup::new();
    let new_admin = Address::generate(&s.env);
    let id = s.pay(MIN_AMOUNT);
    s.client.propose_admin_transfer(&new_admin);
    // A proposal alone changes nothing.
    assert_eq!(
        s.client.try_fail_payment(&new_admin, &id),
        Err(Ok(CrossAssetPaymentError::AdminMismatch))
    );
    s.client.accept_admin_transfer();
    assert_eq!(
        s.client.try_fail_payment(&s.admin, &id),
        Err(Ok(CrossAssetPaymentError::AdminMismatch))
    );
    s.client.fail_payment(&new_admin, &id);
}

#[test]
fn test_invariant_state_version_never_decreases() {
    let s = Setup::new();
    for version in [0, STATE_VERSION, STATE_VERSION + 1] {
        assert!(s.client.try_migrate(&version).is_err());
    }
    let stored: u32 = s.env.as_contract(&s.contract, || {
        s.env
            .storage()
            .persistent()
            .get(&DataKey::StateVersion)
            .unwrap()
    });
    assert_eq!(stored, STATE_VERSION);
}

#[test]
fn test_invariant_migrate_requires_admin_auth() {
    let s = Setup::new();
    // Simulate an older deployment so that migrating to STATE_VERSION is valid.
    s.env.as_contract(&s.contract, || {
        s.env
            .storage()
            .persistent()
            .set(&DataKey::StateVersion, &0u32);
    });
    s.env.mock_auths(&[]);
    assert!(s.client.try_migrate(&STATE_VERSION).is_err());
    s.env.mock_all_auths();
    s.client.migrate(&STATE_VERSION);
}

#[test]
fn test_invariant_underfunded_escrow_fails_without_settling() {
    let s = Setup::new();
    let recipient = Address::generate(&s.env);
    let id = s.pay(MIN_AMOUNT);
    // Stands in for an issuer clawback that leaves the escrow short.
    token::Client::new(&s.env, &s.asset).transfer(&s.contract, &s.sender, &1);

    let short = Err(Ok(CrossAssetPaymentError::ExternalTransferFailed));
    assert_eq!(
        s.client.try_complete_payment(&s.admin, &id, &recipient),
        short
    );
    assert_eq!(s.client.try_fail_payment(&s.admin, &id), short);
    assert_eq!(
        s.client.get_payment(&id).unwrap().status,
        symbol_short!("pending")
    );

    let deadline = s.client.get_payment(&id).unwrap().expires_after_ledger;
    s.env.ledger().set_sequence_number(deadline + 1);
    assert_eq!(s.client.try_expire_payment(&s.admin, &id), short);
    assert_eq!(
        s.client.get_payment(&id).unwrap().status,
        symbol_short!("pending")
    );
}

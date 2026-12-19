//! Tests backing the "Invariants" table in `contracts/orgusd/README.md`.

#![cfg(test)]

use soroban_sdk::{
    Address, Env,
    testutils::{Address as _, Ledger},
};

use crate::{DEFAULT_TIMELOCK_DELAY_SECS, OrgUsdContract, OrgUsdContractClient, OrgUsdError};

const START: u64 = 1_000_000;

fn setup() -> (Env, OrgUsdContractClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let contract_id = env.register(OrgUsdContract, ());
    let client = OrgUsdContractClient::new(&env, &contract_id);
    client.initialize(&Address::generate(&env));
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    client.authorize(&alice);
    client.authorize(&bob);
    (env, client, alice, bob)
}

#[test]
fn test_invariant_supply_equals_sum_of_balances() {
    let (env, client, alice, bob) = setup();
    let check = |expected: i128| {
        assert_eq!(client.total_supply(), expected);
        assert_eq!(client.balance(&alice) + client.balance(&bob), expected);
    };

    check(0);
    client.mint(&alice, &1_000);
    check(1_000);
    client.transfer(&alice, &bob, &400);
    check(1_000);
    client.burn(&bob, &100);
    check(900);
    client.clawback(&alice, &50);
    check(850);

    let mint = client.propose_mint(&bob, &500);
    let clawback = client.propose_clawback(&bob, &300);
    check(850);
    env.ledger()
        .set_timestamp(START + DEFAULT_TIMELOCK_DELAY_SECS);
    client.execute_mint(&mint);
    check(1_350);
    client.execute_clawback(&clawback);
    check(1_050);
}

#[test]
fn test_invariant_overflow_leaves_balances_and_supply_unchanged() {
    let (_env, client, alice, bob) = setup();
    client.mint(&alice, &i128::MAX);

    // Overflows the recipient balance, then only the total supply.
    for account in [&alice, &bob] {
        assert_eq!(client.try_mint(account, &1), Err(Ok(OrgUsdError::Overflow)));
    }
    assert_eq!(client.balance(&alice), i128::MAX);
    assert_eq!(client.balance(&bob), 0);
    assert_eq!(client.total_supply(), i128::MAX);
}

#[test]
fn test_invariant_admin_entrypoints_require_admin_auth() {
    let (env, client, alice, bob) = setup();
    client.mint(&alice, &1_000);
    let mint = client.propose_mint(&alice, &1);
    let clawback = client.propose_clawback(&alice, &1);
    client.propose_admin_transfer(&bob);
    env.ledger()
        .set_timestamp(START + DEFAULT_TIMELOCK_DELAY_SECS);

    env.mock_auths(&[]);
    assert!(client.try_authorize(&alice).is_err());
    assert!(client.try_revoke(&alice).is_err());
    assert!(client.try_freeze(&alice).is_err());
    assert!(client.try_unfreeze(&alice).is_err());
    assert!(client.try_mint(&alice, &1).is_err());
    assert!(client.try_clawback(&alice, &1).is_err());
    assert!(client.try_set_timelock_delay(&0).is_err());
    assert!(client.try_propose_mint(&alice, &1).is_err());
    assert!(client.try_execute_mint(&mint).is_err());
    assert!(client.try_cancel_mint(&mint).is_err());
    assert!(client.try_propose_clawback(&alice, &1).is_err());
    assert!(client.try_execute_clawback(&clawback).is_err());
    assert!(client.try_cancel_clawback(&clawback).is_err());
    assert!(client.try_propose_admin_transfer(&alice).is_err());
    assert!(client.try_cancel_admin_transfer().is_err());
    assert!(client.try_accept_admin_transfer().is_err());
    assert!(client.try_bump_ttl().is_err());

    assert!(client.is_authorized(&alice));
    assert!(!client.is_frozen(&alice));
    assert_eq!(client.total_supply(), 1_000);
    assert_eq!(client.get_pending_admin(), Some(bob));
}

#[test]
fn test_invariant_transfer_requires_sender_auth() {
    let (env, client, alice, bob) = setup();
    client.mint(&alice, &1_000);
    env.mock_auths(&[]);
    assert!(client.try_transfer(&alice, &bob, &1).is_err());
    assert_eq!(client.balance(&alice), 1_000);
}

#[test]
fn test_invariant_revoked_accounts_cannot_send_or_receive() {
    let (_env, client, alice, bob) = setup();
    client.mint(&alice, &1_000);
    client.mint(&bob, &1_000);
    client.revoke(&alice);

    let rejected = Err(Ok(OrgUsdError::AccountNotAuthorized));
    assert_eq!(client.try_transfer(&alice, &bob, &1), rejected);
    assert_eq!(client.try_transfer(&bob, &alice, &1), rejected);
    // Revoking does not confiscate: the balance stays until burned or clawed back.
    assert_eq!(client.balance(&alice), 1_000);
}

#[test]
fn test_invariant_timelocked_ops_wait_for_delay_and_run_once() {
    let (env, client, alice, _bob) = setup();
    client.mint(&alice, &1_000);
    let mint = client.propose_mint(&alice, &500);
    let clawback = client.propose_clawback(&alice, &200);

    env.ledger()
        .set_timestamp(START + DEFAULT_TIMELOCK_DELAY_SECS - 1);
    let locked = Err(Ok(OrgUsdError::TimeLockNotExpired));
    assert_eq!(client.try_execute_mint(&mint), locked);
    assert_eq!(client.try_execute_clawback(&clawback), locked);

    env.ledger()
        .set_timestamp(START + DEFAULT_TIMELOCK_DELAY_SECS);
    client.execute_mint(&mint);
    client.execute_clawback(&clawback);

    let consumed = Err(Ok(OrgUsdError::PendingOpConsumed));
    assert_eq!(client.try_execute_mint(&mint), consumed);
    assert_eq!(client.try_cancel_mint(&mint), consumed);
    assert_eq!(client.try_execute_clawback(&clawback), consumed);
    assert_eq!(client.try_cancel_clawback(&clawback), consumed);
    assert_eq!(client.total_supply(), 1_300);
}

#[test]
fn test_invariant_cancelled_ops_never_execute() {
    let (env, client, alice, _bob) = setup();
    client.mint(&alice, &1_000);
    let mint = client.propose_mint(&alice, &500);
    let clawback = client.propose_clawback(&alice, &200);
    client.cancel_mint(&mint);
    client.cancel_clawback(&clawback);

    env.ledger()
        .set_timestamp(START + DEFAULT_TIMELOCK_DELAY_SECS);
    let consumed = Err(Ok(OrgUsdError::PendingOpConsumed));
    assert_eq!(client.try_execute_mint(&mint), consumed);
    assert_eq!(client.try_execute_clawback(&clawback), consumed);
    assert_eq!(client.total_supply(), 1_000);
}

#[test]
fn test_invariant_timelocked_mint_rechecks_account_status() {
    let (env, client, alice, bob) = setup();
    let to_revoked = client.propose_mint(&alice, &500);
    let to_frozen = client.propose_mint(&bob, &500);
    client.revoke(&alice);
    client.freeze(&bob);

    env.ledger()
        .set_timestamp(START + DEFAULT_TIMELOCK_DELAY_SECS);
    assert_eq!(
        client.try_execute_mint(&to_revoked),
        Err(Ok(OrgUsdError::AccountNotAuthorized))
    );
    assert_eq!(
        client.try_execute_mint(&to_frozen),
        Err(Ok(OrgUsdError::AccountFrozen))
    );
    assert_eq!(client.total_supply(), 0);
}

/// Documents a known limitation: the time-lock is opt-in for the admin.
#[test]
fn test_limitation_direct_mint_and_clawback_skip_the_timelock() {
    let (_env, client, alice, _bob) = setup();
    client.mint(&alice, &1_000);
    client.clawback(&alice, &400);
    assert_eq!(client.total_supply(), 600);

    client.set_timelock_delay(&0);
    let op = client.propose_mint(&alice, &100);
    client.execute_mint(&op);
    assert_eq!(client.total_supply(), 700);
}

#[test]
fn test_invariant_timelocked_ops_reject_non_positive_amounts() {
    let (_env, client, alice, _bob) = setup();
    for amount in [0, -1, i128::MIN] {
        let rejected = Err(Ok(OrgUsdError::ZeroAmount));
        assert_eq!(client.try_propose_mint(&alice, &amount), rejected);
        assert_eq!(client.try_propose_clawback(&alice, &amount), rejected);
    }
}

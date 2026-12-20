#![cfg(test)]

use crate::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, MockAuth, MockAuthInvoke},
    Address, Env, IntoVal, Map, Symbol, Val,
};

fn setup() -> (Env, Address, Address, RevenueSplitContractClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(RevenueSplitContract, ());
    let client = RevenueSplitContractClient::new(&env, &id);
    let admin = Address::generate(&env);
    client.init(&admin, &soroban_sdk::vec![&env, RecipientShare { destination: Address::generate(&env), basis_points: 10_000 }]);
    (env, id, admin, client)
}

fn authorize(env: &Env, id: &Address, address: &Address, function: &str, args: soroban_sdk::Vec<Val>) {
    // Explicit auth replaces the blanket setup mock, so a different address cannot
    // accidentally authorize the pending/current admin.
    env.mock_auths(&[MockAuth {
        address,
        invoke: &MockAuthInvoke {
            contract: id,
            fn_name: function,
            args,
            sub_invokes: &[],
        },
    }]);
}

fn assert_state(env: &Env, id: &Address, admin: &Address, pending: Option<Address>) {
    env.as_contract(id, || {
        assert_eq!(env.storage().persistent().get::<_, Address>(&DataKey::Admin), Some(admin.clone()));
        let record: Option<PendingAdminTransfer> = env.storage().persistent().get(&DataKey::PendingAdmin);
        assert_eq!(record.map(|record| record.proposed), pending);
    });
}

fn assert_event(env: &Env, id: &Address, name: &str, fields: &[(&str, &Address)]) {
    let mut data = Map::<Symbol, Val>::new(env);
    for (key, value) in fields {
        data.set(Symbol::new(env, key), (*value).into_val(env));
    }
    assert_eq!(
        env.events().all().last().unwrap(),
        (id.clone(), soroban_sdk::vec![env, Symbol::new(env, name).into_val(env)], data.into_val(env)),
    );
}

#[test]
fn reproposal_replaces_candidate_and_only_latest_can_accept() {
    let (env, id, admin, client) = setup();
    let first = Address::generate(&env);
    let second = Address::generate(&env);
    client.propose_admin_transfer(&first);
    assert_event(&env, &id, "admin_transfer_proposed_event", &[("current_admin", &admin), ("proposed_admin", &first)]);
    client.propose_admin_transfer(&second);
    assert_event(&env, &id, "admin_transfer_proposed_event", &[("current_admin", &admin), ("proposed_admin", &second)]);
    assert_state(&env, &id, &admin, Some(second.clone()));

    authorize(&env, &id, &first, "accept_admin_transfer", soroban_sdk::vec![&env]);
    assert!(matches!(client.try_accept_admin_transfer(), Err(Err(_))));
    assert_state(&env, &id, &admin, Some(second.clone()));
    authorize(&env, &id, &second, "accept_admin_transfer", soroban_sdk::vec![&env]);
    client.accept_admin_transfer();
    assert_event(&env, &id, "admin_transfer_accepted_event", &[("old_admin", &admin), ("new_admin", &second)]);
    assert_state(&env, &id, &second, None);
    assert_eq!(client.get_pending_admin(), None);
}

#[test]
fn accept_without_proposal_preserves_admin_and_empty_pending_state() {
    let (env, id, admin, client) = setup();
    assert_eq!(client.try_accept_admin_transfer(), Err(Ok(RevenueSplitError::NoPendingAdminTransfer)));
    assert_state(&env, &id, &admin, None);
}

#[test]
fn non_pending_address_cannot_accept() {
    let (env, id, admin, client) = setup();
    let pending = Address::generate(&env);
    let stranger = Address::generate(&env);
    client.propose_admin_transfer(&pending);
    authorize(&env, &id, &stranger, "accept_admin_transfer", soroban_sdk::vec![&env]);
    assert!(matches!(client.try_accept_admin_transfer(), Err(Err(_))));
    assert_state(&env, &id, &admin, Some(pending.clone()));
    assert_eq!(client.get_pending_admin(), Some(pending.clone()));
    authorize(&env, &id, &pending, "accept_admin_transfer", soroban_sdk::vec![&env]);
    client.accept_admin_transfer();
    assert_state(&env, &id, &pending, None);
}

#[test]
fn cancel_after_accept_cannot_undo_transfer() {
    let (env, id, admin, client) = setup();
    let pending = Address::generate(&env);
    client.propose_admin_transfer(&pending);
    client.accept_admin_transfer();
    authorize(&env, &id, &pending, "cancel_admin_transfer", soroban_sdk::vec![&env]);
    assert_eq!(client.try_cancel_admin_transfer(), Err(Ok(RevenueSplitError::NoPendingAdminTransfer)));
    assert_state(&env, &id, &pending, None);
    assert_eq!(client.get_pending_admin(), None);
    assert_ne!(admin, pending);
}

#[test]
fn old_admin_loses_propose_and_cancel_rights_after_accept() {
    let (env, id, admin, client) = setup();
    let successor = Address::generate(&env);
    let next = Address::generate(&env);
    client.propose_admin_transfer(&successor);
    client.accept_admin_transfer();
    authorize(&env, &id, &admin, "propose_admin_transfer", (&next,).into_val(&env));
    assert!(matches!(client.try_propose_admin_transfer(&next), Err(Err(_))));
    assert_state(&env, &id, &successor, None);

    authorize(&env, &id, &successor, "propose_admin_transfer", (&next,).into_val(&env));
    client.propose_admin_transfer(&next);
    authorize(&env, &id, &admin, "cancel_admin_transfer", soroban_sdk::vec![&env]);
    assert!(matches!(client.try_cancel_admin_transfer(), Err(Err(_))));
    assert_state(&env, &id, &successor, Some(next.clone()));
    authorize(&env, &id, &successor, "cancel_admin_transfer", soroban_sdk::vec![&env]);
    client.cancel_admin_transfer();
    assert_event(&env, &id, "admin_transfer_cancelled_event", &[("admin", &successor), ("cancelled_admin", &next)]);
    assert_state(&env, &id, &successor, None);
    assert_eq!(client.get_pending_admin(), None);
    assert_eq!(client.try_accept_admin_transfer(), Err(Ok(RevenueSplitError::NoPendingAdminTransfer)));
}


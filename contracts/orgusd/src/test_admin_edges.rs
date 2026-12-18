use super::*;
use soroban_sdk::{
    IntoVal, Map, Symbol, TryFromVal, Val,
    testutils::{Address as _, Events, MockAuth, MockAuthInvoke},
};

fn setup() -> (Env, Address, OrgUsdContractClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let id = env.register(OrgUsdContract, ());
    let client = OrgUsdContractClient::new(&env, &id);
    client.initialize(&admin);
    (env, admin, client)
}

fn assert_event(env: &Env, first: (&str, &Address), second: (&str, &Address)) {
    let (_, _, data) = env.events().all().last().unwrap();
    let data: Map<Symbol, Val> = Map::try_from_val(env, &data).unwrap();
    assert_eq!(data.get(Symbol::new(env, first.0)), Some(first.1.into_val(env)));
    assert_eq!(data.get(Symbol::new(env, second.0)), Some(second.1.into_val(env)));
}

#[test]
fn repropose_replaces_candidate_and_only_latest_can_accept() {
    let (env, admin, client) = setup();
    let first = Address::generate(&env);
    let second = Address::generate(&env);
    client.propose_admin_transfer(&first);
    assert_event(&env, ("current_admin", &admin), ("proposed_admin", &first));
    client.propose_admin_transfer(&second);
    assert_event(&env, ("current_admin", &admin), ("proposed_admin", &second));
    assert_eq!(client.get_pending_admin(), Some(second.clone()));
    env.mock_auths(&[]);
    assert!(client.mock_auths(&[MockAuth {
        address: &first,
        invoke: &MockAuthInvoke {
            contract: &client.address, fn_name: "accept_admin_transfer",
            args: ().into_val(&env), sub_invokes: &[],
        },
    }]).try_accept_admin_transfer().is_err());
    assert_eq!(client.get_pending_admin(), Some(second.clone()));
    client.mock_auths(&[MockAuth {
        address: &second,
        invoke: &MockAuthInvoke {
            contract: &client.address, fn_name: "accept_admin_transfer",
            args: ().into_val(&env), sub_invokes: &[],
        },
    }]).accept_admin_transfer();
    assert_event(&env, ("old_admin", &admin), ("new_admin", &second));
    assert_eq!(client.get_pending_admin(), None);
    assert_eq!(client.get_pending_admin_transfer(), None);
}

#[test]
fn accept_without_proposal_and_cancel_after_accept_leave_no_pending_state() {
    let (env, admin, client) = setup();
    assert_eq!(client.try_accept_admin_transfer(), Err(Ok(OrgUsdError::NoPendingAdminTransfer)));
    assert_eq!(client.get_pending_admin_transfer(), None);
    let next = Address::generate(&env);
    client.propose_admin_transfer(&next);
    client.accept_admin_transfer();
    assert_event(&env, ("old_admin", &admin), ("new_admin", &next));
    assert!(client.try_cancel_admin_transfer().is_err());
    assert_eq!(client.get_pending_admin(), None);
    assert_eq!(client.get_pending_admin_transfer(), None);
    assert_eq!(client.try_accept_admin_transfer(), Err(Ok(OrgUsdError::NoPendingAdminTransfer)));
}

#[test]
fn old_admin_cannot_authorize_after_accept() {
    let (env, admin, client) = setup();
    let next = Address::generate(&env);
    let account = Address::generate(&env);
    client.propose_admin_transfer(&next);
    client.accept_admin_transfer();
    env.mock_auths(&[]);
    assert!(client.mock_auths(&[MockAuth {
        address: &admin,
        invoke: &MockAuthInvoke {
            contract: &client.address, fn_name: "authorize",
            args: (account.clone(),).into_val(&env), sub_invokes: &[],
        },
    }]).try_authorize(&account).is_err());
    client.mock_auths(&[MockAuth {
        address: &next,
        invoke: &MockAuthInvoke {
            contract: &client.address, fn_name: "authorize",
            args: (account.clone(),).into_val(&env), sub_invokes: &[],
        },
    }]).authorize(&account);
    assert_eq!(client.get_pending_admin_transfer(), None);
}

#[test]
fn cancellation_event_identifies_replaced_candidate() {
    let (env, admin, client) = setup();
    let next = Address::generate(&env);
    client.propose_admin_transfer(&next);
    client.cancel_admin_transfer();
    assert_event(&env, ("admin", &admin), ("cancelled_admin", &next));
    assert_eq!(client.get_pending_admin_transfer(), None);
}

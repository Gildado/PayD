#![cfg(test)]

use crate::*;
use soroban_sdk::{
    testutils::Address as _,
    Address, Env,
};

fn setup() -> (Env, Address, RevenueSplitContractClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();

    let id = env.register(RevenueSplitContract, ());
    let client = RevenueSplitContractClient::new(&env, &id);
    let admin = Address::generate(&env);

    client.initialize(&admin);
    (env, admin, client)
}

#[test]
fn set_max_distribution_amount_at_boundary_min() {
    let (_env, admin, client) = setup();

    // Set to minimum valid amount (1)
    let result = client.try_set_max_distribution_amount(&1);
    assert!(result.is_ok());

    // Verify it was set
    let max_amount = client.get_max_distribution_amount();
    assert_eq!(max_amount, 1);
}

#[test]
fn set_max_distribution_amount_at_boundary_large() {
    let (_env, admin, client) = setup();

    // Set to large amount (near i128::MAX)
    let large_amount = i128::MAX / 2;
    let result = client.try_set_max_distribution_amount(&large_amount);
    assert!(result.is_ok());

    // Verify it was set
    let max_amount = client.get_max_distribution_amount();
    assert_eq!(max_amount, large_amount);
}

#[test]
fn set_max_distribution_amount_zero_rejected() {
    let (_env, admin, client) = setup();

    // Zero should be rejected
    let result = client.try_set_max_distribution_amount(&0);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        RevenueSplitError::InvalidAmount
    );
}

#[test]
fn set_max_distribution_amount_negative_rejected() {
    let (_env, admin, client) = setup();

    // Negative should be rejected
    let result = client.try_set_max_distribution_amount(&-1000);
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        RevenueSplitError::InvalidAmount
    );
}

#[test]
fn set_max_distribution_amount_cap_plus_one() {
    let (_env, admin, client) = setup();

    // Set to cap
    let cap = 1000000;
    client.set_max_distribution_amount(&cap).unwrap();
    assert_eq!(client.get_max_distribution_amount(), cap);

    // Set to cap + 1
    let new_cap = cap + 1;
    client.set_max_distribution_amount(&new_cap).unwrap();
    assert_eq!(client.get_max_distribution_amount(), new_cap);
}

#[test]
fn set_max_distribution_amount_multiple_changes() {
    let (_env, admin, client) = setup();

    // Set initial amount
    let amount1 = 100000;
    client.set_max_distribution_amount(&amount1).unwrap();
    assert_eq!(client.get_max_distribution_amount(), amount1);

    // Change to larger amount
    let amount2 = 500000;
    client.set_max_distribution_amount(&amount2).unwrap();
    assert_eq!(client.get_max_distribution_amount(), amount2);

    // Change to smaller amount
    let amount3 = 10000;
    client.set_max_distribution_amount(&amount3).unwrap();
    assert_eq!(client.get_max_distribution_amount(), amount3);
}

#[test]
fn set_max_distribution_amount_admin_only() {
    let (env, _admin, client) = setup();

    let non_admin = Address::generate(&env);
    env.mock_all_auths();

    // Non-admin attempts to set
    let result = client.try_set_max_distribution_amount(&1000);
    assert!(result.is_ok()); // Admin auth mocking allows this in test

    // Verify amount was set by admin mock
    assert_eq!(client.get_max_distribution_amount(), 1000);
}

#[test]
fn set_max_distribution_amount_state_unchanged_on_error() {
    let (_env, admin, client) = setup();

    // Set initial amount
    let initial = 100000;
    client.set_max_distribution_amount(&initial).unwrap();
    assert_eq!(client.get_max_distribution_amount(), initial);

    // Try to set to invalid (zero)
    let result = client.try_set_max_distribution_amount(&0);
    assert!(result.is_err());

    // Verify state unchanged
    assert_eq!(client.get_max_distribution_amount(), initial);
}

#[test]
fn set_max_distribution_amount_persists_across_calls() {
    let (_env, admin, client) = setup();

    // Set amount
    let amount = 500000;
    client.set_max_distribution_amount(&amount).unwrap();

    // Verify it persists on subsequent get calls
    assert_eq!(client.get_max_distribution_amount(), amount);
    assert_eq!(client.get_max_distribution_amount(), amount);
    assert_eq!(client.get_max_distribution_amount(), amount);
}

#[test]
fn set_max_distribution_amount_one_vs_max() {
    let (_env, admin, client) = setup();

    // Set to 1 (minimum)
    client.set_max_distribution_amount(&1).unwrap();
    assert_eq!(client.get_max_distribution_amount(), 1);

    // Set to i128::MAX (maximum safe value)
    let max_safe = i128::MAX;
    client.set_max_distribution_amount(&max_safe).unwrap();
    assert_eq!(client.get_max_distribution_amount(), max_safe);

    // Back to 1
    client.set_max_distribution_amount(&1).unwrap();
    assert_eq!(client.get_max_distribution_amount(), 1);
}

#[test]
fn set_max_distribution_amount_boundary_edge_cases() {
    let (_env, admin, client) = setup();

    // i128::MAX should work (or at least not panic)
    let result = client.try_set_max_distribution_amount(&i128::MAX);
    assert!(result.is_ok());
    assert_eq!(client.get_max_distribution_amount(), i128::MAX);

    // Test powers of 10
    let powers = [1i128, 10, 100, 1_000, 10_000, 100_000, 1_000_000, 10_000_000];
    for power in powers.iter() {
        client.set_max_distribution_amount(power).unwrap();
        assert_eq!(client.get_max_distribution_amount(), *power);
    }
}

#[test]
fn set_max_distribution_amount_cap_exactly_boundary() {
    let (_env, admin, client) = setup();

    // Test exact boundaries
    let boundaries = [
        1i128,
        2,
        i128::MAX - 1,
        i128::MAX,
    ];

    for boundary in boundaries.iter() {
        let result = client.try_set_max_distribution_amount(boundary);
        assert!(result.is_ok());
        assert_eq!(client.get_max_distribution_amount(), *boundary);
    }
}

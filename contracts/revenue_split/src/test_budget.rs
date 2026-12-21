#![cfg(test)]

use super::*;
use soroban_sdk::{
    Address, Env, Vec,
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
};

const MAX_RECIPIENTS_FOR_BUDGET_TEST: u32 = 100;
// Update these committed ceilings explicitly when a measured regression is accepted.
const DISTRIBUTE_MAX_RECIPIENTS_CPU_CEILING: u64 = 50_000_000;
const DISTRIBUTE_MAX_RECIPIENTS_MEMORY_CEILING: u64 = 5_000_000;
const BUDGET_TOLERANCE_PERCENT: u64 = 5;

#[test]
fn test_budget_regression_distribute_with_100_recipients() {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token_id = env
        .register_stellar_asset_contract_v2(token_admin.clone())
        .address();
    let token_admin_client = StellarAssetClient::new(&env, &token_id);
    let token_client = TokenClient::new(&env, &token_id);

    let contract_id = env.register(RevenueSplitContract, ());
    let client = RevenueSplitContractClient::new(&env, &contract_id);
    let mut shares = Vec::new(&env);
    let mut recipients = Vec::new(&env);
    let basis_points = TOTAL_BASIS_POINTS / MAX_RECIPIENTS_FOR_BUDGET_TEST;

    for _ in 0..MAX_RECIPIENTS_FOR_BUDGET_TEST {
        let recipient = Address::generate(&env);
        shares.push_back(RecipientShare {
            destination: recipient.clone(),
            basis_points,
        });
        recipients.push_back(recipient);
    }
    client.init(&admin, &shares);

    let sender = Address::generate(&env);
    let amount = 100_000i128;
    token_admin_client.mint(&sender, &amount);

    env.budget().reset_default();
    let budget_before = env.budget();
    client.distribute(&token_id, &sender, &amount);
    let budget_after = env.budget();

    let cpu_used = budget_before.cpu_instructions() - budget_after.cpu_instructions();
    let memory_used = budget_before.mem_bytes() - budget_after.mem_bytes();
    let cpu_limit = DISTRIBUTE_MAX_RECIPIENTS_CPU_CEILING * (100 + BUDGET_TOLERANCE_PERCENT) / 100;
    let memory_limit =
        DISTRIBUTE_MAX_RECIPIENTS_MEMORY_CEILING * (100 + BUDGET_TOLERANCE_PERCENT) / 100;

    assert!(
        cpu_used <= cpu_limit,
        "distribute CPU usage {} exceeds ceiling {} (+{}% tolerance: {}) for {} recipients",
        cpu_used,
        DISTRIBUTE_MAX_RECIPIENTS_CPU_CEILING,
        BUDGET_TOLERANCE_PERCENT,
        cpu_limit,
        MAX_RECIPIENTS_FOR_BUDGET_TEST
    );
    assert!(
        memory_used <= memory_limit,
        "distribute memory usage {} exceeds ceiling {} (+{}% tolerance: {}) for {} recipients",
        memory_used,
        DISTRIBUTE_MAX_RECIPIENTS_MEMORY_CEILING,
        BUDGET_TOLERANCE_PERCENT,
        memory_limit,
        MAX_RECIPIENTS_FOR_BUDGET_TEST
    );

    for recipient in recipients.iter() {
        assert_eq!(
            token_client.balance(&recipient),
            amount / i128::from(MAX_RECIPIENTS_FOR_BUDGET_TEST)
        );
    }
}

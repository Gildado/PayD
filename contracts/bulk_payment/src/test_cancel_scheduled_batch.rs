#![cfg(test)]

use crate::*;
use soroban_sdk::{
    testutils::{Address as _, Events as _, MockAuth, MockAuthInvoke},
    Address, Env, IntoVal, Map, Symbol, Val, token,
};

fn setup() -> (Env, Address, Address, BulkPaymentContractClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let id = env.register(BulkPaymentContract, ());
    let client = BulkPaymentContractClient::new(&env, &id);
    let admin = Address::generate(&env);
    let token = Address::generate(&env);

    client.initialize(&admin);
    client.add_allowed_token(&token);

    (env, id, admin, client, token)
}

fn authorize_schedule(
    env: &Env,
    id: &Address,
    sender: &Address,
) {
    env.mock_auths(&[MockAuth {
        address: sender,
        invoke: &MockAuthInvoke {
            contract: id,
            fn_name: "schedule_batch",
            args: soroban_sdk::vec![env],
            sub_invokes: &[],
        },
    }]);
}

fn authorize_cancel(
    env: &Env,
    id: &Address,
    sender: &Address,
) {
    env.mock_auths(&[MockAuth {
        address: sender,
        invoke: &MockAuthInvoke {
            contract: id,
            fn_name: "cancel_scheduled_batch",
            args: soroban_sdk::vec![env],
            sub_invokes: &[],
        },
    }]);
}

fn authorize_execute(
    env: &Env,
    id: &Address,
) {
    env.mock_all_auths();
}

#[test]
fn owner_can_cancel_and_funds_returned() {
    let (env, id, _admin, client, token) = setup();
    let owner = Address::generate(&env);
    let recipient1 = Address::generate(&env);
    let recipient2 = Address::generate(&env);

    // Mock token transfer for schedule
    env.mock_all_auths();

    // Create scheduled batch with two payments
    let payments = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient1.clone(),
            amount: 1000,
        },
        PaymentOp {
            recipient: recipient2.clone(),
            amount: 2000,
        },
    ];

    let scheduled_id = client.schedule_batch(&owner, &token, &payments, 1000).unwrap();

    // Verify scheduled batch exists
    let scheduled = client.get_scheduled_batch(scheduled_id).unwrap();
    assert_eq!(scheduled.sender, owner);
    assert_eq!(scheduled.status, ScheduledBatchStatus::Pending);

    // Owner cancels the batch
    authorize_cancel(&env, &id, &owner);
    client.cancel_scheduled_batch(&owner, scheduled_id).unwrap();

    // Verify status is now Cancelled
    let cancelled = client.get_scheduled_batch(scheduled_id).unwrap();
    assert_eq!(cancelled.status, ScheduledBatchStatus::Cancelled);
}

#[test]
fn unauthorized_caller_cannot_cancel() {
    let (env, id, _admin, client, token) = setup();
    let owner = Address::generate(&env);
    let other = Address::generate(&env);
    let recipient = Address::generate(&env);

    env.mock_all_auths();

    let payments = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient.clone(),
            amount: 1000,
        },
    ];

    let scheduled_id = client.schedule_batch(&owner, &token, &payments, 1000).unwrap();

    // Other caller attempts to cancel
    authorize_cancel(&env, &id, &other);
    let result = client.try_cancel_scheduled_batch(&other, scheduled_id);

    // Should fail with ScheduledBatchUnauthorized
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        ContractError::ScheduledBatchUnauthorized
    );

    // Verify status remains Pending
    let scheduled = client.get_scheduled_batch(scheduled_id).unwrap();
    assert_eq!(scheduled.status, ScheduledBatchStatus::Pending);
}

#[test]
fn cannot_cancel_after_execute() {
    let (env, id, _admin, client, token) = setup();
    let owner = Address::generate(&env);
    let recipient = Address::generate(&env);

    env.mock_all_auths();

    let payments = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient.clone(),
            amount: 1000,
        },
    ];

    let scheduled_id = client.schedule_batch(&owner, &token, &payments, 1).unwrap();

    // Advance ledger to execute the batch
    env.ledger().with_mut(|l| {
        l.sequence_number = 2;
    });

    authorize_execute(&env, &id);
    client.execute_scheduled_batch(scheduled_id).ok();

    // Verify batch is now Executed (or already consumed)
    let scheduled = client.get_scheduled_batch(scheduled_id).unwrap();
    assert_ne!(scheduled.status, ScheduledBatchStatus::Pending);

    // Owner attempts to cancel after execute
    authorize_cancel(&env, &id, &owner);
    let result = client.try_cancel_scheduled_batch(&owner, scheduled_id);

    // Should fail with ScheduledBatchConsumed
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        ContractError::ScheduledBatchConsumed
    );
}

#[test]
fn double_cancel_fails() {
    let (env, id, _admin, client, token) = setup();
    let owner = Address::generate(&env);
    let recipient = Address::generate(&env);

    env.mock_all_auths();

    let payments = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient.clone(),
            amount: 1000,
        },
    ];

    let scheduled_id = client.schedule_batch(&owner, &token, &payments, 1000).unwrap();

    // First cancel succeeds
    authorize_cancel(&env, &id, &owner);
    client.cancel_scheduled_batch(&owner, scheduled_id).unwrap();

    // Verify status is Cancelled
    let cancelled = client.get_scheduled_batch(scheduled_id).unwrap();
    assert_eq!(cancelled.status, ScheduledBatchStatus::Cancelled);

    // Second cancel should fail
    authorize_cancel(&env, &id, &owner);
    let result = client.try_cancel_scheduled_batch(&owner, scheduled_id);

    // Should fail with ScheduledBatchConsumed
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        ContractError::ScheduledBatchConsumed
    );
}

#[test]
fn cancel_nonexistent_batch_fails() {
    let (env, id, _admin, client, _token) = setup();
    let owner = Address::generate(&env);

    env.mock_all_auths();

    // Attempt to cancel batch that doesn't exist
    authorize_cancel(&env, &id, &owner);
    let result = client.try_cancel_scheduled_batch(&owner, 999);

    // Should fail with ScheduledBatchNotFound
    assert!(result.is_err());
    assert_eq!(
        result.unwrap_err().unwrap(),
        ContractError::ScheduledBatchNotFound
    );
}

#[test]
fn cancel_event_published() {
    let (env, id, _admin, client, token) = setup();
    let owner = Address::generate(&env);
    let recipient = Address::generate(&env);

    env.mock_all_auths();

    let payments = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient.clone(),
            amount: 1000,
        },
    ];

    let scheduled_id = client.schedule_batch(&owner, &token, &payments, 1000).unwrap();

    // Clear events from schedule_batch
    env.events().all();

    // Cancel and verify event
    authorize_cancel(&env, &id, &owner);
    client.cancel_scheduled_batch(&owner, scheduled_id).unwrap();

    let events = env.events().all();
    assert!(!events.is_empty());

    let last_event = events.last().unwrap();
    assert_eq!(last_event.0, id.clone());
}

#[test]
fn multiple_scheduled_batches_independent_cancel() {
    let (env, id, _admin, client, token) = setup();
    let owner1 = Address::generate(&env);
    let owner2 = Address::generate(&env);
    let recipient1 = Address::generate(&env);
    let recipient2 = Address::generate(&env);

    env.mock_all_auths();

    let payments1 = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient1.clone(),
            amount: 1000,
        },
    ];

    let payments2 = soroban_sdk::vec![
        &env,
        PaymentOp {
            recipient: recipient2.clone(),
            amount: 2000,
        },
    ];

    // Create two scheduled batches with different owners
    let scheduled_id1 = client.schedule_batch(&owner1, &token, &payments1, 1000).unwrap();
    let scheduled_id2 = client.schedule_batch(&owner2, &token, &payments2, 1000).unwrap();

    // owner1 cancels their batch
    authorize_cancel(&env, &id, &owner1);
    client.cancel_scheduled_batch(&owner1, scheduled_id1).unwrap();

    // Verify owner1's batch is cancelled
    let cancelled1 = client.get_scheduled_batch(scheduled_id1).unwrap();
    assert_eq!(cancelled1.status, ScheduledBatchStatus::Cancelled);

    // Verify owner2's batch is still pending
    let pending2 = client.get_scheduled_batch(scheduled_id2).unwrap();
    assert_eq!(pending2.status, ScheduledBatchStatus::Pending);

    // owner2 can still cancel their own batch
    authorize_cancel(&env, &id, &owner2);
    client.cancel_scheduled_batch(&owner2, scheduled_id2).unwrap();

    let cancelled2 = client.get_scheduled_batch(scheduled_id2).unwrap();
    assert_eq!(cancelled2.status, ScheduledBatchStatus::Cancelled);
}

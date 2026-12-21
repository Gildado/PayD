// Issue #2050 — expiry of stale pending path payments.
//
// Covers: expiry is refused before and at the timeout ledger, succeeds on the
// first ledger after it, cannot repeat, blocks later completion/failure, keeps
// the escrowed funds recoverable through `withdraw`, and respects the circuit breaker.

#![cfg(test)]

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::token;

const INITIATION_LEDGER: u32 = 100;
const EXPIRY_LEDGER: u32 = INITIATION_LEDGER + PATH_PAYMENT_TIMEOUT_LEDGERS;
const AMOUNT: i128 = 1_000;

struct Fixture {
    env: Env,
    client: AssetPathPaymentContractClient<'static>,
    contract_id: Address,
    token: Address,
    from: Address,
    to: Address,
}

fn setup() -> Fixture {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(INITIATION_LEDGER);

    let admin = Address::generate(&env);
    let from = Address::generate(&env);
    let to = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    token::StellarAssetClient::new(&env, &token).mint(&from, &AMOUNT);

    let contract_id = env.register(AssetPathPaymentContract, ());
    let client = AssetPathPaymentContractClient::new(&env, &contract_id);
    client.init(&admin);

    Fixture {
        env,
        client,
        contract_id,
        token,
        from,
        to,
    }
}

/// Initiates a payment for `AMOUNT` at the current ledger and returns its id.
fn initiate(f: &Fixture) -> u64 {
    f.client.initiate_path_payment(
        &f.from,
        &f.to,
        &f.token,
        &f.token,
        &AMOUNT,
        &1,
        &AMOUNT,
        &Vec::new(&f.env),
    )
}

fn set_ledger(f: &Fixture, sequence: u32) {
    f.env.ledger().set_sequence_number(sequence);
}

fn status_of(f: &Fixture, payment_id: u64) -> Symbol {
    f.client.get_payment(&payment_id).unwrap().status
}

// ── Early expiry is refused ───────────────────────────────────────────────────

/// Expiring well before the timeout ledger fails and leaves the payment pending.
#[test]
fn test_expire_rejects_early_expiry() {
    let f = setup();
    let id = initiate(&f);

    set_ledger(&f, INITIATION_LEDGER + 1);
    assert_eq!(
        f.client.try_expire_path_payment(&id),
        Err(Ok(PathPaymentError::PaymentNotExpired))
    );
    assert_eq!(status_of(&f, id), symbol_short!("pending"));
}

/// The timeout ledger itself is still inside the window: expiry needs a strictly later ledger.
#[test]
fn test_expire_rejects_exactly_at_timeout_ledger() {
    let f = setup();
    let id = initiate(&f);

    set_ledger(&f, EXPIRY_LEDGER);
    assert_eq!(
        f.client.try_expire_path_payment(&id),
        Err(Ok(PathPaymentError::PaymentNotExpired))
    );
    assert_eq!(status_of(&f, id), symbol_short!("pending"));
}

// ── On-time expiry succeeds ───────────────────────────────────────────────────

/// On the first ledger after the timeout the payment expires and is marked `expired`.
#[test]
fn test_expire_succeeds_on_first_ledger_after_timeout() {
    let f = setup();
    let id = initiate(&f);

    set_ledger(&f, EXPIRY_LEDGER + 1);
    let events_before = f.env.events().all().len();
    f.client.expire_path_payment(&id);

    assert_eq!(status_of(&f, id), symbol_short!("expired"));
    let record = f.client.get_payment(&id).unwrap();
    assert!(record.error_message.is_some());
    assert_eq!(f.env.events().all().len(), events_before + 1);
}

// ── Double expiry is refused ──────────────────────────────────────────────────

/// Expiring the same payment twice fails with `PaymentNotPending` the second time.
#[test]
fn test_expire_rejects_double_expiry() {
    let f = setup();
    let id = initiate(&f);

    set_ledger(&f, EXPIRY_LEDGER + 1);
    f.client.expire_path_payment(&id);
    assert_eq!(
        f.client.try_expire_path_payment(&id),
        Err(Ok(PathPaymentError::PaymentNotPending))
    );
}

/// An expired payment can no longer be completed or failed.
#[test]
fn test_expired_payment_cannot_complete_or_fail() {
    let f = setup();
    let id = initiate(&f);

    set_ledger(&f, EXPIRY_LEDGER + 1);
    f.client.expire_path_payment(&id);

    assert_eq!(
        f.client.try_complete_path_payment(&id, &AMOUNT, &AMOUNT),
        Err(Ok(PathPaymentError::PaymentNotPending))
    );
    assert_eq!(
        f.client.try_fail_path_payment(
            &id,
            &1u32,
            &String::from_str(&f.env, "late failure"),
            &false
        ),
        Err(Ok(PathPaymentError::PaymentNotPending))
    );
}

// ── Unknown payments and circuit breaker ──────────────────────────────────────

#[test]
fn test_expire_rejects_unknown_payment() {
    let f = setup();
    set_ledger(&f, EXPIRY_LEDGER + 1);
    assert_eq!(
        f.client.try_expire_path_payment(&999u64),
        Err(Ok(PathPaymentError::PaymentNotFound))
    );
}

/// Payments with no recorded expiry (created before this entrypoint existed) cannot expire.
#[test]
fn test_expire_rejects_payment_without_recorded_expiry() {
    let f = setup();
    let id = initiate(&f);

    f.env.as_contract(&f.contract_id, || {
        f.env
            .storage()
            .persistent()
            .remove(&DataKey::PaymentExpiry(id));
    });

    set_ledger(&f, EXPIRY_LEDGER + 1_000);
    assert_eq!(
        f.client.try_expire_path_payment(&id),
        Err(Ok(PathPaymentError::PaymentNotExpired))
    );
    assert_eq!(status_of(&f, id), symbol_short!("pending"));
}

#[test]
fn test_expire_rejected_while_paused() {
    let f = setup();
    let id = initiate(&f);

    f.client.set_paused(&true);
    set_ledger(&f, EXPIRY_LEDGER + 1);
    assert_eq!(
        f.client.try_expire_path_payment(&id),
        Err(Ok(PathPaymentError::ContractPaused))
    );
    assert_eq!(status_of(&f, id), symbol_short!("pending"));
}

// ── Funds recovery ────────────────────────────────────────────────────────────

/// Expiry moves no funds; the admin recovers the escrowed amount with `withdraw`.
#[test]
fn test_expired_funds_are_recoverable_via_withdraw() {
    let f = setup();
    let id = initiate(&f);
    let token_client = token::Client::new(&f.env, &f.token);
    assert_eq!(token_client.balance(&f.contract_id), AMOUNT);

    set_ledger(&f, EXPIRY_LEDGER + 1);
    f.client.expire_path_payment(&id);
    assert_eq!(
        token_client.balance(&f.contract_id),
        AMOUNT,
        "expiry must not move funds"
    );

    f.client.withdraw(&f.token, &AMOUNT, &f.from);
    assert_eq!(token_client.balance(&f.contract_id), 0);
    assert_eq!(token_client.balance(&f.from), AMOUNT);
}

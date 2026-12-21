// Issue #1756 — Upgrade simulation tests for smart_wallet
//
// Run on Linux per contracts/README.md:
//   cargo test -p smart_wallet -- upgrade

#![cfg(test)]

use crate::{
    DataKey, Ed25519Proof, SignatureProof, SignerKey, SmartWalletContract,
    SmartWalletContractClient, WalletError,
};
use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, String, Vec,
    crypto::Hash,
    testutils::{Address as _, Events as _},
};

fn make_signer(env: &Env, seed: u8) -> SignerKey {
    let bytes: [u8; 32] = [seed; 32];
    SignerKey::Ed25519(BytesN::from_array(env, &bytes))
}

fn setup_wallet() -> (Env, Address, SmartWalletContractClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register(SmartWalletContract, ());
    let client = SmartWalletContractClient::new(&env, &contract_id);

    let signer = make_signer(&env, 1);
    let signers = Vec::from_array(&env, [signer]);
    client.init(&signers, &1u32);

    (env, contract_id, client)
}

// ── Issue #1756 ───────────────────────────────────────────────────────────────

/// Signer set and threshold survive a simulated WASM upgrade.
///
/// smart_wallet has no `mark_upgrade`; the upgrade lifecycle here is modelled
/// as simply reading all state back after `migrate()` succeeds, verifying that
/// the instance storage layout is compatible.
#[test]
fn test_state_survives_upgrade_simulation() {
    let (_, _, client) = setup_wallet();

    let threshold_before = client.threshold().unwrap();
    let count_before = client.signer_count().unwrap();

    // The closest proxy to a live WASM upgrade in the test harness:
    // migrate() is the first call a new WASM version would make.
    client.migrate(&1u32);

    let threshold_after = client.threshold().unwrap();
    let count_after = client.signer_count().unwrap();

    assert_eq!(
        threshold_before, threshold_after,
        "threshold must survive upgrade"
    );
    assert_eq!(
        count_before, count_after,
        "signer count must survive upgrade"
    );
}

/// migrate() advances StateVersion; downgrade is rejected with StateVersionDowngrade.
#[test]
fn test_migrate_advances_then_rejects_downgrade() {
    let (_, _, client) = setup_wallet();
    client.migrate(&1u32);
    let result = client.try_migrate(&1u32);
    assert!(
        result.is_err(),
        "migrating to same version must return StateVersionDowngrade"
    );
}

/// Exceeding compiled STATE_VERSION panics.
#[test]
#[should_panic]
fn test_migrate_exceeds_compiled_version_panics() {
    let (_, _, client) = setup_wallet();
    client.migrate(&(crate::STATE_VERSION + 1));
}

// ── Issue #2049: threshold-authorised upgrade tracking ────────────────────────

fn ed25519_signer(env: &Env, seed: u8) -> (SignerKey, SigningKey) {
    let signing_key = SigningKey::from_bytes(&[seed; 32]);
    let public_key = BytesN::from_array(env, &signing_key.verifying_key().to_bytes());
    (SignerKey::Ed25519(public_key), signing_key)
}

fn ed25519_proof(env: &Env, payload: &Hash<32>, signing_key: &SigningKey) -> SignatureProof {
    let signature = signing_key.sign(payload.to_array().as_slice());
    SignatureProof::Ed25519(Ed25519Proof {
        public_key: BytesN::from_array(env, &signing_key.verifying_key().to_bytes()),
        signature: BytesN::from_array(env, &signature.to_bytes()),
    })
}

/// mark_upgrade needs the wallet's own authorization. Without it the call fails and
/// no record is written.
#[test]
fn test_mark_upgrade_requires_wallet_authorization() {
    let env = Env::default();
    let (signer, _) = ed25519_signer(&env, 1);
    let signers = Vec::from_array(&env, [signer]);
    let contract_id = env.register(SmartWalletContract, ());
    let client = SmartWalletContractClient::new(&env, &contract_id);
    client.init(&signers, &1u32);

    let result = client.try_mark_upgrade(&String::from_str(&env, "0.0.2"));
    assert!(result.is_err(), "mark_upgrade must require wallet authorization");
    assert_eq!(client.upgrade_history().len(), 0);
    assert_eq!(client.deployed_version(), String::from_str(&env, crate::VERSION));
}

/// The authorization behind mark_upgrade is the signer threshold: with 2-of-2 required,
/// one signature is not enough and two are.
#[test]
fn test_upgrade_authorization_requires_signer_threshold() {
    let env = Env::default();
    let (signer_a, key_a) = ed25519_signer(&env, 11);
    let (signer_b, key_b) = ed25519_signer(&env, 12);
    let signers = Vec::from_array(&env, [signer_a, signer_b]);
    let contract_id = env.register(SmartWalletContract, ());
    let client = SmartWalletContractClient::new(&env, &contract_id);
    client.init(&signers, &2u32);

    let payload = env
        .crypto()
        .sha256(&Bytes::from_slice(&env, &[7u8; 32]));
    let one_signature = Vec::from_array(&env, [ed25519_proof(&env, &payload, &key_a)]);
    let two_signatures = Vec::from_array(
        &env,
        [
            ed25519_proof(&env, &payload, &key_a),
            ed25519_proof(&env, &payload, &key_b),
        ],
    );

    env.as_contract(&contract_id, || {
        assert_eq!(
            SmartWalletContract::verify_signatures_inner(&env, &payload, &one_signature),
            Err(WalletError::NotEnoughSignatures)
        );
        assert_eq!(
            SmartWalletContract::verify_signatures_inner(&env, &payload, &two_signatures),
            Ok(())
        );
    });
}

/// With the wallet authorized, mark_upgrade records the upgrade, updates the deployed
/// version and emits exactly one ContractUpgradedEvent.
#[test]
fn test_mark_upgrade_records_history_and_emits_event() {
    let (env, contract_id, client) = setup_wallet();

    let before = env.events().all().len();
    client.mark_upgrade(&String::from_str(&env, "0.0.2"));
    assert_eq!(env.events().all().len(), before + 1);

    assert_eq!(client.deployed_version(), String::from_str(&env, "0.0.2"));
    let history = client.upgrade_history();
    assert_eq!(history.len(), 1);
    let record = history.get(0).unwrap();
    assert_eq!(record.admin, contract_id);
    assert_eq!(record.previous_version, String::from_str(&env, crate::VERSION));
    assert_eq!(record.new_version, String::from_str(&env, "0.0.2"));
}

/// Re-recording the deployed version is rejected.
#[test]
fn test_mark_upgrade_rejects_unchanged_version() {
    let (env, _, client) = setup_wallet();
    let result = client.try_mark_upgrade(&String::from_str(&env, crate::VERSION));
    assert_eq!(result, Err(Ok(WalletError::UpgradeVersionUnchanged)));
    assert_eq!(client.upgrade_history().len(), 0);
}

/// The upgrade history is persisted with the shared persistent TTL policy.
#[test]
fn test_upgrade_history_extends_persistent_ttl() {
    let (env, contract_id, client) = setup_wallet();
    client.mark_upgrade(&String::from_str(&env, "0.0.2"));

    let ttl = env.as_contract(&contract_id, || {
        env.storage().persistent().get_ttl(&DataKey::UpgradeHistory)
    });
    assert!(
        ttl >= crate::PERSISTENT_TTL_EXTEND_TO - 1,
        "upgrade history must be extended to PERSISTENT_TTL_EXTEND_TO"
    );
}

# Session Keys Threat Model

## Overview
Session keys enable delegated signing authority for the smart wallet contract with scoped permissions. This document outlines the security model, threat vectors, and mitigations.

## Session Key Design

A session key contains:
- **id**: Unique identifier (BytesN<32>)
- **delegated_signer**: The signer key that can use this session
- **allowed_contracts**: List of contract addresses this key can invoke
- **max_spend**: Maximum total amount that can be spent via this key
- **spent**: Cumulative amount spent to track against max_spend
- **expiry_ledger**: Ledger sequence number at which the key expires
- **revoked**: Boolean flag indicating if key has been revoked

## Threat Vectors & Mitigations

### 1. Unauthorized Use of Session Key
**Threat**: An attacker intercepts or steals a session key and uses it beyond its intended scope.

**Mitigations**:
- Session keys are scoped to specific contracts (allowed_contracts list)
- Each invocation is checked against the allowed_contracts before execution
- Session keys have a maximum spend limit that is enforced across all transactions
- Session keys have an expiry ledger that is strictly enforced

**Verification**: `__check_auth` validates that:
- Current ledger <= expiry_ledger
- Cumulative spent + current transaction amount <= max_spend
- Current contract is in allowed_contracts

### 2. Session Key Delegation Chain
**Threat**: A compromised session key could be re-delegated, creating an uncontrolled chain of authority.

**Mitigations**:
- Session keys are NOT transferable or re-delegatable
- A session key holder cannot create new session keys
- Only the multisig threshold (original signers) can create or revoke session keys

### 3. Spend Limit Bypass
**Threat**: An attacker attempts to bypass the spend limit through multiple transactions or re-using the key.

**Mitigations**:
- Spend tracking is cumulative and persistent in contract storage
- Each transaction increments the spent counter atomically
- Transactions are rejected if `spent + amount > max_spend`
- Spent counter is never reset except via key revocation and recreation

### 4. Expiry Bypass
**Threat**: An attacker attempts to use an expired session key.

**Mitigations**:
- Expiry is checked before any operation using the session key
- Current ledger sequence is compared against expiry_ledger
- Expired keys are immediately rejected in `__check_auth`

### 5. Scope Creep (Contract Authorization)
**Threat**: A session key is used to invoke a contract outside its allowed list.

**Mitigations**:
- allowed_contracts is a whitelist, not a blacklist
- Only explicitly listed contracts can be invoked with the session key
- Invocation of unlisted contracts results in authorization failure

### 6. Revocation Bypass
**Threat**: An attacker uses a session key after it has been revoked by the signers.

**Mitigations**:
- revoke_session_key sets the revoked flag
- `__check_auth` checks the revoked flag before allowing any operation
- Revocation is immediate and irreversible (no grace period)

### 7. Storage Manipulation
**Threat**: An attacker attempts to modify session key storage directly.

**Mitigations**:
- Session keys are stored in persistent storage using DataKey::SessionKey(id)
- Only the SmartWalletContract can write to these keys
- Storage is immutable from outside the contract

### 8. Session Key Creation Abuse
**Threat**: Original signers create excessive session keys or with overly broad permissions.

**Mitigations**:
- This is a governance risk, not a technical vulnerability
- Signers must collectively agree to create session keys (multisig requirement via __check_auth)
- Audit trail can be reviewed via contract events (future implementation)

## Security Assumptions

1. **Signer Threshold Security**: The original multisig threshold is secure and not compromised
2. **Ledger Integrity**: The Soroban ledger sequence number is accurate and cannot be manipulated
3. **Cryptography**: Ed25519 and Secp256k1 signatures are cryptographically secure
4. **Contract Isolation**: Other contracts cannot modify session key storage

## Usage Guidelines

### Safe Practices
- Create session keys with the minimum required spend limit
- Use short expiry times appropriate for the use case
- Restrict to only necessary contracts in allowed_contracts
- Revoke session keys immediately when no longer needed
- Monitor session key usage patterns for suspicious behavior

### Unsafe Practices
- Creating session keys with max_spend equal to i128::MAX
- Setting expiry_ledger far in the future
- Allowing access to critical contracts (admin functions)
- Reusing session key IDs across multiple delegations
- Sharing session key details between multiple parties

## Future Enhancements

1. **Session Key Events**: Emit events on creation, revocation, and usage
2. **Spending History**: Query recent spending patterns on a session key
3. **Sub-delegations**: Allow limited sub-delegation to other accounts
4. **Dynamic Limits**: Support time-based or activity-based spend limits
5. **Recovery**: Support session key recovery mechanisms

## Audit Considerations

- Verify that all calls to create_session_key go through multisig authorization
- Confirm that revoked keys are never usable
- Validate that spend limits are strictly enforced
- Test expiry boundaries (at ledger, before ledger, after ledger)
- Verify contract scope enforcement

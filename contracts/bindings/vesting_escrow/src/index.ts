import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}




export const ContractError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"NotInitialized"},
  3: {message:"Unauthorized"},
  /**
   * Duration must be >= cliff duration.
   */
  4: {message:"InvalidDuration"},
  /**
   * Amount must be > 0.
   */
  5: {message:"InvalidAmount"},
  /**
   * Grant has already been revoked or is inactive.
   */
  6: {message:"AlreadyRevoked"},
  /**
   * Contract is paused â€” claim and clawback operations are suspended.
   */
  7: {message:"ContractPaused"},
  /**
   * Operation already processed in this ledger sequence.
   */
  8: {message:"LedgerReplayDetected"},
  /**
   * Vesting grant is no longer active (required for beneficiary transfer).
   */
  9: {message:"GrantInactive"},
  /**
   * Same admin address supplied â€” no change required.
   */
  10: {message:"SameAdmin"},
  /**
   * Clawback amount must be positive.
   */
  11: {message:"InvalidClawbackAmount"},
  /**
   * Extension seconds must be positive.
   */
  12: {message:"InvalidExtension"},
  /**
   * Partial clawback would reduce the grant below what has already been claimed.
   */
  13: {message:"ClawbackBelowClaimed"},
  /**
   * Duration overflow when extending the vesting schedule.
   */
  14: {message:"DurationOverflow"},
  /**
   * Accounting invariant violated: clawback amount exceeds remaining total.
   */
  15: {message:"InvariantViolation"},
  /**
   * New beneficiary is the same as the current beneficiary.
   */
  16: {message:"SameBeneficiary"},
  /**
   * start_time of zero is rejected â€” it almost certainly indicates a missing field.
   */
  17: {message:"InvalidStartTime"},
  /**
   * duration_seconds must be greater than zero.
   */
  18: {message:"ZeroDuration"},
  /**
   * No pending beneficiary transfer to accept or cancel.
   */
  19: {message:"TransferNotInitiated"},
  /**
   * A beneficiary transfer is already pending; cancel it first.
   */
  20: {message:"TransferAlreadyPending"},
  /**
   * No pending admin transfer to accept or cancel.
   */
  21: {message:"NoPendingAdminTransfer"},
  /**
   * Proposed admin does not match the caller.
   */
  22: {message:"NotProposedAdmin"},
  /**
   * Ledger timestamp observed by a fund-moving call is behind the last recorded value.
   */
  23: {message:"TimestampRegression"},
  /**
   * Pending admin transfer proposal has passed its expiry ledger.
   */
  24: {message:"AdminTransferExpired"}
}
















export interface VestingConfig {
  beneficiary: string;
  claimed_amount: i128;
  clawback_admin: string;
  cliff_seconds: u64;
  duration_seconds: u64;
  is_active: boolean;
  start_time: u64;
  token: string;
  total_amount: i128;
}


export interface VestingSnapshot {
  claimable_amount: i128;
  claimed_amount: i128;
  is_active: boolean;
  locked_amount: i128;
  progress_bps: u32;
  timestamp: u64;
  total_amount: i128;
  vested_amount: i128;
}

export type DataKey = {tag: "Config", values: void} | {tag: "Admin", values: void} | {tag: "LastClaimLedger", values: void} | {tag: "LastClawbackLedger", values: void} | {tag: "Paused", values: void} | {tag: "Version", values: void} | {tag: "PendingBeneficiaryTransfer", values: void} | {tag: "PendingAdmin", values: void} | {tag: "StateVersion", values: void} | {tag: "LastObservedTimestamp", values: void};


/**
 * Stored under [`DataKey::PendingAdmin`] for two-step admin transfer with expiry.
 */
export interface PendingAdminTransfer {
  expires_after_ledger: u32;
  proposed: string;
}

export interface Client {
  /**
   * Construct and simulate a name transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the human-readable contract name (SEP-0034).
   */
  name: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the contract version string (SEP-0034).
   */
  version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a author transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the contract author / organization (SEP-0034).
   */
  author: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a initialize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Funds and initializes the vesting escrow.
   * 
   * This function can only be called once. The `funder` authorizes the
   * transfer of `amount` tokens into the contract, after which the grant
   * becomes claimable according to the configured cliff and duration.
   * 
   * The `admin` address has governance rights (pause, set_admin, bump_ttl).
   * The `clawback_admin` has operational rights (clawback, partial_clawback,
   * extend_vesting, transfer_beneficiary).
   */
  initialize: ({funder, beneficiary, token, start_time, cliff_seconds, duration_seconds, amount, clawback_admin, admin}: {funder: string, beneficiary: string, token: string, start_time: u64, cliff_seconds: u64, duration_seconds: u64, amount: i128, clawback_admin: string, admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfers administrative control to a new admin address.
   * 
   * Only the current admin may call this function. If `new_admin` equals
   * the current admin the call returns `SameAdmin` without side effects.
   */
  set_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current admin address.
   */
  get_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Result<string>>>

  /**
   * Construct and simulate a propose_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Proposes a new admin for two-step transfer with expiry.
   * 
   * Only the current admin may call this. The proposed admin must call
   * `accept_admin_transfer` within `ADMIN_TRANSFER_EXPIRY_LEDGERS` ledgers.
   * Proposing the current admin returns `SameAdmin`. Replaces any prior
   * pending proposal and resets the expiry clock.
   */
  propose_admin_transfer: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a accept_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Accepts a pending admin transfer.
   * 
   * Only the proposed admin may call this (no extra argument — the proposed
   * address is read from storage). Returns `AdminTransferExpired` if the
   * proposal has passed its expiry ledger.
   */
  accept_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a pending admin transfer.
   * 
   * Only the current admin may call this. Returns `NoPendingAdminTransfer`
   * when there is no pending proposal to cancel.
   */
  cancel_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pending_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the pending admin address, or `None` if no transfer is pending or
   * the proposal has expired.
   */
  get_pending_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pause or unpause the contract.
   * 
   * When paused, `claim` and `clawback` (including `partial_clawback`) are
   * rejected with `ContractPaused`. Read-only functions and admin governance
   * functions (`set_admin`, `bump_ttl`, `set_paused`) remain available.
   * 
   * Only the current admin may call this.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns `true` if the contract is currently paused.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a get_version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current contract version.
   */
  get_version: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a mark_upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Marks the contract as upgraded to a new version (admin only).
   * Used for tracking contract state evolution and enabling state migrations.
   */
  mark_upgrade: ({new_version}: {new_version: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Claims all currently vested and unclaimed tokens for the beneficiary.
   * 
   * The beneficiary must authorize the call. If no new tokens have vested,
   * the function is a no-op.
   */
  claim: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Terminates future vesting and returns unvested tokens to the clawback admin.
   * 
   * Already vested but unclaimed tokens remain in escrow for the beneficiary.
   * The clawback admin must authorize the call.
   */
  clawback: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a partial_clawback transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Clawback a specific amount of unvested tokens without terminating the grant.
   * 
   * This allows the clawback admin to reduce the grant size while keeping
   * the vesting schedule active. The amount must not reduce the total below
   * what has already been claimed. Requires the clawback admin to authorize.
   */
  partial_clawback: ({amount}: {amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a extend_vesting transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Extends the vesting duration by `additional_seconds`.
   * 
   * This allows the clawback admin to prolong the vesting period without
   * changing the cliff. Only callable while the grant is active. The
   * additional seconds must be positive.
   */
  extend_vesting: ({additional_seconds}: {additional_seconds: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_vested_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the amount that has vested at the current ledger timestamp.
   */
  get_vested_amount: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_claimable_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the amount that is vested and not yet claimed.
   */
  get_claimable_amount: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current escrow configuration.
   */
  get_config: (options?: MethodOptions) => Promise<AssembledTransaction<VestingConfig>>

  /**
   * Construct and simulate a get_locked_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the amount still held by the escrow contract for this grant.
   * 
   * This includes vested-but-unclaimed tokens and, while the grant is active,
   * future unvested tokens. It never returns a negative value.
   */
  get_locked_amount: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a preview_vested_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the vested amount at an arbitrary timestamp without changing state.
   */
  preview_vested_amount: ({timestamp}: {timestamp: u64}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a get_vesting_progress_bps transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns current vesting progress in basis points where 10_000 is 100%.
   */
  get_vesting_progress_bps: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_vesting_snapshot transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns a compact read-only snapshot of the current escrow state.
   */
  get_vesting_snapshot: (options?: MethodOptions) => Promise<AssembledTransaction<VestingSnapshot>>

  /**
   * Construct and simulate a transfer_beneficiary transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Transfers the vesting grant to a new beneficiary address. Only the
   * `clawback_admin` may call this (e.g. to handle account migration).
   * The new beneficiary inherits all unclaimed vested and future tokens.
   */
  transfer_beneficiary: ({new_beneficiary}: {new_beneficiary: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a initiate_beneficiary_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initiates a two-phase beneficiary transfer. Only the current
   * beneficiary or the contract admin may call this.  The caller
   * passes their address for authentication; the contract verifies
   * it matches either the current beneficiary or the admin.
   * The new beneficiary must call `accept_beneficiary_transfer` to finalize.
   * 
   * While a transfer is pending, no new transfer may be initiated
   * (`TransferAlreadyPending`). The current beneficiary may cancel
   * at any time via `cancel_beneficiary_transfer`.
   */
  initiate_beneficiary_transfer: ({caller, new_beneficiary}: {caller: string, new_beneficiary: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a accept_beneficiary_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Finalizes a pending beneficiary transfer.  The new beneficiary must
   * authorize this call.  After acceptance the vesting grant is fully
   * transferred and the pending state is cleared.
   */
  accept_beneficiary_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_beneficiary_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a pending beneficiary transfer.  Only the current beneficiary
   * may call this.  The pending state is cleared and the grant remains
   * with the current beneficiary.
   */
  cancel_beneficiary_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a bump_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Extends TTL for the vesting configuration and admin entries.
   * Only the admin may call this.
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_last_claim_ledger transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the ledger sequence of the last successful claim.
   */
  get_last_claim_ledger: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_last_clawback_ledger transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the ledger sequence of the last successful clawback.
   */
  get_last_clawback_ledger: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances the stored `StateVersion` to `to_version`, running any
   * version-specific data transformations in between.  Callers must be
   * the contract admin.  Downgrades (to_version ≤ current) are rejected
   * because rewinding schema changes would corrupt state.
   */
  migrate: ({to_version}: {to_version: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAADUNvbnRyYWN0RXJyb3IAAAAAAAAYAAAAAAAAABJBbHJlYWR5SW5pdGlhbGl6ZWQAAAAAAAEAAAAAAAAADk5vdEluaXRpYWxpemVkAAAAAAACAAAAAAAAAAxVbmF1dGhvcml6ZWQAAAADAAAAI0R1cmF0aW9uIG11c3QgYmUgPj0gY2xpZmYgZHVyYXRpb24uAAAAAA9JbnZhbGlkRHVyYXRpb24AAAAABAAAABNBbW91bnQgbXVzdCBiZSA+IDAuAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAABQAAAC5HcmFudCBoYXMgYWxyZWFkeSBiZWVuIHJldm9rZWQgb3IgaXMgaW5hY3RpdmUuAAAAAAAOQWxyZWFkeVJldm9rZWQAAAAAAAYAAABIQ29udHJhY3QgaXMgcGF1c2VkIMOi4oKs4oCdIGNsYWltIGFuZCBjbGF3YmFjayBvcGVyYXRpb25zIGFyZSBzdXNwZW5kZWQuAAAADkNvbnRyYWN0UGF1c2VkAAAAAAAHAAAANE9wZXJhdGlvbiBhbHJlYWR5IHByb2Nlc3NlZCBpbiB0aGlzIGxlZGdlciBzZXF1ZW5jZS4AAAAUTGVkZ2VyUmVwbGF5RGV0ZWN0ZWQAAAAIAAAARlZlc3RpbmcgZ3JhbnQgaXMgbm8gbG9uZ2VyIGFjdGl2ZSAocmVxdWlyZWQgZm9yIGJlbmVmaWNpYXJ5IHRyYW5zZmVyKS4AAAAAAA1HcmFudEluYWN0aXZlAAAAAAAACQAAADhTYW1lIGFkbWluIGFkZHJlc3Mgc3VwcGxpZWQgw6LigqzigJ0gbm8gY2hhbmdlIHJlcXVpcmVkLgAAAAlTYW1lQWRtaW4AAAAAAAAKAAAAIUNsYXdiYWNrIGFtb3VudCBtdXN0IGJlIHBvc2l0aXZlLgAAAAAAABVJbnZhbGlkQ2xhd2JhY2tBbW91bnQAAAAAAAALAAAAI0V4dGVuc2lvbiBzZWNvbmRzIG11c3QgYmUgcG9zaXRpdmUuAAAAABBJbnZhbGlkRXh0ZW5zaW9uAAAADAAAAExQYXJ0aWFsIGNsYXdiYWNrIHdvdWxkIHJlZHVjZSB0aGUgZ3JhbnQgYmVsb3cgd2hhdCBoYXMgYWxyZWFkeSBiZWVuIGNsYWltZWQuAAAAFENsYXdiYWNrQmVsb3dDbGFpbWVkAAAADQAAADZEdXJhdGlvbiBvdmVyZmxvdyB3aGVuIGV4dGVuZGluZyB0aGUgdmVzdGluZyBzY2hlZHVsZS4AAAAAABBEdXJhdGlvbk92ZXJmbG93AAAADgAAAEdBY2NvdW50aW5nIGludmFyaWFudCB2aW9sYXRlZDogY2xhd2JhY2sgYW1vdW50IGV4Y2VlZHMgcmVtYWluaW5nIHRvdGFsLgAAAAASSW52YXJpYW50VmlvbGF0aW9uAAAAAAAPAAAAN05ldyBiZW5lZmljaWFyeSBpcyB0aGUgc2FtZSBhcyB0aGUgY3VycmVudCBiZW5lZmljaWFyeS4AAAAAD1NhbWVCZW5lZmljaWFyeQAAAAAQAAAAVnN0YXJ0X3RpbWUgb2YgemVybyBpcyByZWplY3RlZCDDouKCrOKAnSBpdCBhbG1vc3QgY2VydGFpbmx5IGluZGljYXRlcyBhIG1pc3NpbmcgZmllbGQuAAAAAAAQSW52YWxpZFN0YXJ0VGltZQAAABEAAAArZHVyYXRpb25fc2Vjb25kcyBtdXN0IGJlIGdyZWF0ZXIgdGhhbiB6ZXJvLgAAAAAMWmVyb0R1cmF0aW9uAAAAEgAAADRObyBwZW5kaW5nIGJlbmVmaWNpYXJ5IHRyYW5zZmVyIHRvIGFjY2VwdCBvciBjYW5jZWwuAAAAFFRyYW5zZmVyTm90SW5pdGlhdGVkAAAAEwAAADtBIGJlbmVmaWNpYXJ5IHRyYW5zZmVyIGlzIGFscmVhZHkgcGVuZGluZzsgY2FuY2VsIGl0IGZpcnN0LgAAAAAWVHJhbnNmZXJBbHJlYWR5UGVuZGluZwAAAAAAFAAAAC5ObyBwZW5kaW5nIGFkbWluIHRyYW5zZmVyIHRvIGFjY2VwdCBvciBjYW5jZWwuAAAAAAAWTm9QZW5kaW5nQWRtaW5UcmFuc2ZlcgAAAAAAFQAAAClQcm9wb3NlZCBhZG1pbiBkb2VzIG5vdCBtYXRjaCB0aGUgY2FsbGVyLgAAAAAAABBOb3RQcm9wb3NlZEFkbWluAAAAFgAAAFJMZWRnZXIgdGltZXN0YW1wIG9ic2VydmVkIGJ5IGEgZnVuZC1tb3ZpbmcgY2FsbCBpcyBiZWhpbmQgdGhlIGxhc3QgcmVjb3JkZWQgdmFsdWUuAAAAAAATVGltZXN0YW1wUmVncmVzc2lvbgAAAAAXAAAAPVBlbmRpbmcgYWRtaW4gdHJhbnNmZXIgcHJvcG9zYWwgaGFzIHBhc3NlZCBpdHMgZXhwaXJ5IGxlZGdlci4AAAAAAAAUQWRtaW5UcmFuc2ZlckV4cGlyZWQAAAAY",
        "AAAABQAAAEZFbWl0dGVkIHdoZW4gdGhlIHZlc3RpbmcgZXNjcm93IGlzIHN1Y2Nlc3NmdWxseSBmdW5kZWQgYW5kIGNvbmZpZ3VyZWQuAAAAAAAAAAAAF1Zlc3RpbmdJbml0aWFsaXplZEV2ZW50AAAAAAEAAAAZdmVzdGluZ19pbml0aWFsaXplZF9ldmVudAAAAAAAAAgAAAAAAAAAC2JlbmVmaWNpYXJ5AAAAABMAAAABAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAAAAAAAAx0b3RhbF9hbW91bnQAAAALAAAAAAAAAAAAAAANY2xpZmZfc2Vjb25kcwAAAAAAAAYAAAAAAAAAAAAAABBkdXJhdGlvbl9zZWNvbmRzAAAABgAAAAAAAAAAAAAACnN0YXJ0X3RpbWUAAAAAAAYAAAAAAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAAAAAA5jbGF3YmFja19hZG1pbgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAD9FbWl0dGVkIHdoZW4gdGhlIGJlbmVmaWNpYXJ5IHN1Y2Nlc3NmdWxseSBjbGFpbXMgdmVzdGVkIHRva2Vucy4AAAAAAAAAABJUb2tlbnNDbGFpbWVkRXZlbnQAAAAAAAEAAAAUdG9rZW5zX2NsYWltZWRfZXZlbnQAAAADAAAAAAAAAAtiZW5lZmljaWFyeQAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAANdG90YWxfY2xhaW1lZAAAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAEtFbWl0dGVkIHdoZW4gdGhlIGNsYXdiYWNrIGFkbWluIHRlcm1pbmF0ZXMgdGhlIGdyYW50IGVhcmx5IChmdWxsIGNsYXdiYWNrKS4AAAAAAAAAABVDbGF3YmFja0V4ZWN1dGVkRXZlbnQAAAAAAAABAAAAF2NsYXdiYWNrX2V4ZWN1dGVkX2V2ZW50AAAAAAMAAAAAAAAADmNsYXdiYWNrX2FkbWluAAAAAAATAAAAAQAAAAAAAAARdW52ZXN0ZWRfcmV0dXJuZWQAAAAAAAALAAAAAAAAAAAAAAAQdmVzdGVkX3JlbWFpbmluZwAAAAsAAAAAAAAAAg==",
        "AAAABQAAADxFbWl0dGVkIHdoZW4gdGhlIGNsYXdiYWNrIGFkbWluIGV4ZWN1dGVzIGEgcGFydGlhbCBjbGF3YmFjay4AAAAAAAAAHFBhcnRpYWxDbGF3YmFja0V4ZWN1dGVkRXZlbnQAAAABAAAAH3BhcnRpYWxfY2xhd2JhY2tfZXhlY3V0ZWRfZXZlbnQAAAAAAwAAAAAAAAAOY2xhd2JhY2tfYWRtaW4AAAAAABMAAAABAAAAAAAAAA9jbGF3YmFja19hbW91bnQAAAAACwAAAAAAAAAAAAAAD3JlbWFpbmluZ190b3RhbAAAAAALAAAAAAAAAAI=",
        "AAAABQAAAEVFbWl0dGVkIHdoZW4gdGhlIGJlbmVmaWNpYXJ5IGFkZHJlc3MgaXMgdHJhbnNmZXJyZWQgdG8gYSBuZXcgYWNjb3VudC4AAAAAAAAAAAAAG0JlbmVmaWNpYXJ5VHJhbnNmZXJyZWRFdmVudAAAAAABAAAAHWJlbmVmaWNpYXJ5X3RyYW5zZmVycmVkX2V2ZW50AAAAAAAAAgAAAAAAAAAPb2xkX2JlbmVmaWNpYXJ5AAAAABMAAAABAAAAAAAAAA9uZXdfYmVuZWZpY2lhcnkAAAAAEwAAAAAAAAAC",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gYSBiZW5lZmljaWFyeSB0cmFuc2ZlciBpcyBpbml0aWF0ZWQgKHR3by1waGFzZSBmbG93KS4AAAAAAAAAAAAWVHJhbnNmZXJJbml0aWF0ZWRFdmVudAAAAAAAAQAAABh0cmFuc2Zlcl9pbml0aWF0ZWRfZXZlbnQAAAACAAAAAAAAAA9vbGRfYmVuZWZpY2lhcnkAAAAAEwAAAAAAAAAAAAAAD25ld19iZW5lZmljaWFyeQAAAAATAAAAAAAAAAI=",
        "AAAABQAAADxFbWl0dGVkIHdoZW4gdGhlIG5ldyBiZW5lZmljaWFyeSBhY2NlcHRzIGEgcGVuZGluZyB0cmFuc2Zlci4AAAAAAAAAFVRyYW5zZmVyQWNjZXB0ZWRFdmVudAAAAAAAAAEAAAAXdHJhbnNmZXJfYWNjZXB0ZWRfZXZlbnQAAAAAAgAAAAAAAAAPb2xkX2JlbmVmaWNpYXJ5AAAAABMAAAAAAAAAAAAAAA9uZXdfYmVuZWZpY2lhcnkAAAAAEwAAAAAAAAAC",
        "AAAABQAAADlFbWl0dGVkIHdoZW4gYSBwZW5kaW5nIGJlbmVmaWNpYXJ5IHRyYW5zZmVyIGlzIGNhbmNlbGxlZC4AAAAAAAAAAAAAFlRyYW5zZmVyQ2FuY2VsbGVkRXZlbnQAAAAAAAEAAAAYdHJhbnNmZXJfY2FuY2VsbGVkX2V2ZW50AAAAAgAAAAAAAAAPb2xkX2JlbmVmaWNpYXJ5AAAAABMAAAAAAAAAAAAAABVjYW5jZWxsZWRfYmVuZWZpY2lhcnkAAAAAAAATAAAAAAAAAAI=",
        "AAAABQAAADdFbWl0dGVkIHdoZW4gdGhlIHZlc3Rpbmcgc2NoZWR1bGUgZHVyYXRpb24gaXMgZXh0ZW5kZWQuAAAAAAAAAAAcVmVzdGluZ1NjaGVkdWxlRXh0ZW5kZWRFdmVudAAAAAEAAAAfdmVzdGluZ19zY2hlZHVsZV9leHRlbmRlZF9ldmVudAAAAAAFAAAAAAAAAA5jbGF3YmFja19hZG1pbgAAAAAAEwAAAAEAAAAAAAAAEXByZXZpb3VzX2R1cmF0aW9uAAAAAAAABgAAAAAAAAAAAAAADG5ld19kdXJhdGlvbgAAAAYAAAAAAAAAAAAAAAxwcmV2aW91c19lbmQAAAAGAAAAAAAAAAAAAAAHbmV3X2VuZAAAAAAGAAAAAAAAAAI=",
        "AAAABQAAADNFbWl0dGVkIHdoZW4gYSB0d28tc3RlcCBhZG1pbiB0cmFuc2ZlciBpcyBwcm9wb3NlZC4AAAAAAAAAABpBZG1pblRyYW5zZmVyUHJvcG9zZWRFdmVudAAAAAAAAQAAAB1hZG1pbl90cmFuc2Zlcl9wcm9wb3NlZF9ldmVudAAAAAAAAAIAAAAAAAAADWN1cnJlbnRfYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAOcHJvcG9zZWRfYWRtaW4AAAAAABMAAAAAAAAAAg==",
        "AAAABQAAADVFbWl0dGVkIHdoZW4gdGhlIHByb3Bvc2VkIGFkbWluIGFjY2VwdHMgdGhlIHRyYW5zZmVyLgAAAAAAAAAAAAAaQWRtaW5UcmFuc2ZlckFjY2VwdGVkRXZlbnQAAAAAAAEAAAAdYWRtaW5fdHJhbnNmZXJfYWNjZXB0ZWRfZXZlbnQAAAAAAAACAAAAAAAAAAlvbGRfYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAAAAAAC",
        "AAAABQAAADpFbWl0dGVkIHdoZW4gdGhlIGN1cnJlbnQgYWRtaW4gY2FuY2VscyBhIHBlbmRpbmcgdHJhbnNmZXIuAAAAAAAAAAAAG0FkbWluVHJhbnNmZXJDYW5jZWxsZWRFdmVudAAAAAABAAAAHmFkbWluX3RyYW5zZmVyX2NhbmNlbGxlZF9ldmVudAAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAPY2FuY2VsbGVkX2FkbWluAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAEJFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IGlzIHBhdXNlZCBvciB1bnBhdXNlZCAoY2lyY3VpdCBicmVha2VyKS4AAAAAAAAAAAAaQ29udHJhY3RTdGF0dXNDaGFuZ2VkRXZlbnQAAAAAAAEAAAAdY29udHJhY3Rfc3RhdHVzX2NoYW5nZWRfZXZlbnQAAAAAAAACAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAAAAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAADdFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IGlzIHVwZ3JhZGVkIHRvIGEgbmV3IHZlcnNpb24uAAAAAAAAAAAVQ29udHJhY3RVcGdyYWRlZEV2ZW50AAAAAAAAAQAAABdjb250cmFjdF91cGdyYWRlZF9ldmVudAAAAAADAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAAAAAAtvbGRfdmVyc2lvbgAAAAAEAAAAAAAAAAAAAAALbmV3X3ZlcnNpb24AAAAABAAAAAAAAAAC",
        "AAAAAQAAAAAAAAAAAAAADVZlc3RpbmdDb25maWcAAAAAAAAJAAAAAAAAAAtiZW5lZmljaWFyeQAAAAATAAAAAAAAAA5jbGFpbWVkX2Ftb3VudAAAAAAACwAAAAAAAAAOY2xhd2JhY2tfYWRtaW4AAAAAABMAAAAAAAAADWNsaWZmX3NlY29uZHMAAAAAAAAGAAAAAAAAABBkdXJhdGlvbl9zZWNvbmRzAAAABgAAAAAAAAAJaXNfYWN0aXZlAAAAAAAAAQAAAAAAAAAKc3RhcnRfdGltZQAAAAAABgAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAx0b3RhbF9hbW91bnQAAAAL",
        "AAAAAQAAAAAAAAAAAAAAD1Zlc3RpbmdTbmFwc2hvdAAAAAAIAAAAAAAAABBjbGFpbWFibGVfYW1vdW50AAAACwAAAAAAAAAOY2xhaW1lZF9hbW91bnQAAAAAAAsAAAAAAAAACWlzX2FjdGl2ZQAAAAAAAAEAAAAAAAAADWxvY2tlZF9hbW91bnQAAAAAAAALAAAAAAAAAAxwcm9ncmVzc19icHMAAAAEAAAAAAAAAAl0aW1lc3RhbXAAAAAAAAAGAAAAAAAAAAx0b3RhbF9hbW91bnQAAAALAAAAAAAAAA12ZXN0ZWRfYW1vdW50AAAAAAAACw==",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAACgAAAAAAAAAAAAAABkNvbmZpZwAAAAAAAAAAAAAAAAAFQWRtaW4AAAAAAAAAAAAAP1RyYWNrcyB0aGUgbGFzdCBsZWRnZXIgc2VxdWVuY2UgaW4gd2hpY2ggYSBjbGFpbSB3YXMgcHJvY2Vzc2VkLgAAAAAPTGFzdENsYWltTGVkZ2VyAAAAAAAAAABCVHJhY2tzIHRoZSBsYXN0IGxlZGdlciBzZXF1ZW5jZSBpbiB3aGljaCBhIGNsYXdiYWNrIHdhcyBwcm9jZXNzZWQuAAAAAAASTGFzdENsYXdiYWNrTGVkZ2VyAAAAAAAAAAAAO0VtZXJnZW5jeSBwYXVzZSBmbGFnIChjaXJjdWl0IGJyZWFrZXIsIHN0b3JlZCBpbiBJbnN0YW5jZSkuAAAAAAZQYXVzZWQAAAAAAAAAAAAmQ29udHJhY3QgdmVyc2lvbiBmb3IgdXBncmFkZSB0cmFja2luZy4AAAAAAAdWZXJzaW9uAAAAAAAAAAA3UGVuZGluZyBuZXcgYmVuZWZpY2lhcnkgYWRkcmVzcyBmb3IgdHdvLXBoYXNlIHRyYW5zZmVyLgAAAAAaUGVuZGluZ0JlbmVmaWNpYXJ5VHJhbnNmZXIAAAAAAAAAAAA2UGVuZGluZyBuZXcgYWRtaW4gYWRkcmVzcyBmb3IgdHdvLXN0ZXAgYWRtaW4gdHJhbnNmZXIuAAAAAAAMUGVuZGluZ0FkbWluAAAAAAAAACVTdGF0ZSB2ZXJzaW9uIGZvciBtaWdyYXRpb24gdHJhY2tpbmcuAAAAAAAADFN0YXRlVmVyc2lvbgAAAAAAAABOTGFzdCBsZWRnZXIgdGltZXN0YW1wIG9ic2VydmVkIGJlZm9yZSBhIGZ1bmQtbW92aW5nIGNhbGwgKG1vbm90b25pY2l0eSBndWFyZCkuAAAAAAAVTGFzdE9ic2VydmVkVGltZXN0YW1wAAAA",
        "AAAAAQAAAE9TdG9yZWQgdW5kZXIgW2BEYXRhS2V5OjpQZW5kaW5nQWRtaW5gXSBmb3IgdHdvLXN0ZXAgYWRtaW4gdHJhbnNmZXIgd2l0aCBleHBpcnkuAAAAAAAAAAAUUGVuZGluZ0FkbWluVHJhbnNmZXIAAAACAAAAAAAAABRleHBpcmVzX2FmdGVyX2xlZGdlcgAAAAQAAAAAAAAACHByb3Bvc2VkAAAAEw==",
        "AAAAAAAAADRSZXR1cm5zIHRoZSBodW1hbi1yZWFkYWJsZSBjb250cmFjdCBuYW1lIChTRVAtMDAzNCkuAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAC9SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAa1GdW5kcyBhbmQgaW5pdGlhbGl6ZXMgdGhlIHZlc3RpbmcgZXNjcm93LgoKVGhpcyBmdW5jdGlvbiBjYW4gb25seSBiZSBjYWxsZWQgb25jZS4gVGhlIGBmdW5kZXJgIGF1dGhvcml6ZXMgdGhlCnRyYW5zZmVyIG9mIGBhbW91bnRgIHRva2VucyBpbnRvIHRoZSBjb250cmFjdCwgYWZ0ZXIgd2hpY2ggdGhlIGdyYW50CmJlY29tZXMgY2xhaW1hYmxlIGFjY29yZGluZyB0byB0aGUgY29uZmlndXJlZCBjbGlmZiBhbmQgZHVyYXRpb24uCgpUaGUgYGFkbWluYCBhZGRyZXNzIGhhcyBnb3Zlcm5hbmNlIHJpZ2h0cyAocGF1c2UsIHNldF9hZG1pbiwgYnVtcF90dGwpLgpUaGUgYGNsYXdiYWNrX2FkbWluYCBoYXMgb3BlcmF0aW9uYWwgcmlnaHRzIChjbGF3YmFjaywgcGFydGlhbF9jbGF3YmFjaywKZXh0ZW5kX3Zlc3RpbmcsIHRyYW5zZmVyX2JlbmVmaWNpYXJ5KS4AAAAAAAAKaW5pdGlhbGl6ZQAAAAAACQAAAAAAAAAGZnVuZGVyAAAAAAATAAAAAAAAAAtiZW5lZmljaWFyeQAAAAATAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACnN0YXJ0X3RpbWUAAAAAAAYAAAAAAAAADWNsaWZmX3NlY29uZHMAAAAAAAAGAAAAAAAAABBkdXJhdGlvbl9zZWNvbmRzAAAABgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAA5jbGF3YmFja19hZG1pbgAAAAAAEwAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAMNUcmFuc2ZlcnMgYWRtaW5pc3RyYXRpdmUgY29udHJvbCB0byBhIG5ldyBhZG1pbiBhZGRyZXNzLgoKT25seSB0aGUgY3VycmVudCBhZG1pbiBtYXkgY2FsbCB0aGlzIGZ1bmN0aW9uLiBJZiBgbmV3X2FkbWluYCBlcXVhbHMKdGhlIGN1cnJlbnQgYWRtaW4gdGhlIGNhbGwgcmV0dXJucyBgU2FtZUFkbWluYCB3aXRob3V0IHNpZGUgZWZmZWN0cy4AAAAACXNldF9hZG1pbgAAAAAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAACJSZXR1cm5zIHRoZSBjdXJyZW50IGFkbWluIGFkZHJlc3MuAAAAAAAJZ2V0X2FkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAATVQcm9wb3NlcyBhIG5ldyBhZG1pbiBmb3IgdHdvLXN0ZXAgdHJhbnNmZXIgd2l0aCBleHBpcnkuCgpPbmx5IHRoZSBjdXJyZW50IGFkbWluIG1heSBjYWxsIHRoaXMuIFRoZSBwcm9wb3NlZCBhZG1pbiBtdXN0IGNhbGwKYGFjY2VwdF9hZG1pbl90cmFuc2ZlcmAgd2l0aGluIGBBRE1JTl9UUkFOU0ZFUl9FWFBJUllfTEVER0VSU2AgbGVkZ2Vycy4KUHJvcG9zaW5nIHRoZSBjdXJyZW50IGFkbWluIHJldHVybnMgYFNhbWVBZG1pbmAuIFJlcGxhY2VzIGFueSBwcmlvcgpwZW5kaW5nIHByb3Bvc2FsIGFuZCByZXNldHMgdGhlIGV4cGlyeSBjbG9jay4AAAAAAAAWcHJvcG9zZV9hZG1pbl90cmFuc2ZlcgAAAAAAAQAAAAAAAAAJbmV3X2FkbWluAAAAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAANhBY2NlcHRzIGEgcGVuZGluZyBhZG1pbiB0cmFuc2Zlci4KCk9ubHkgdGhlIHByb3Bvc2VkIGFkbWluIG1heSBjYWxsIHRoaXMgKG5vIGV4dHJhIGFyZ3VtZW50IOKAlCB0aGUgcHJvcG9zZWQKYWRkcmVzcyBpcyByZWFkIGZyb20gc3RvcmFnZSkuIFJldHVybnMgYEFkbWluVHJhbnNmZXJFeHBpcmVkYCBpZiB0aGUKcHJvcG9zYWwgaGFzIHBhc3NlZCBpdHMgZXhwaXJ5IGxlZGdlci4AAAAVYWNjZXB0X2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAJZDYW5jZWxzIGEgcGVuZGluZyBhZG1pbiB0cmFuc2Zlci4KCk9ubHkgdGhlIGN1cnJlbnQgYWRtaW4gbWF5IGNhbGwgdGhpcy4gUmV0dXJucyBgTm9QZW5kaW5nQWRtaW5UcmFuc2ZlcmAKd2hlbiB0aGVyZSBpcyBubyBwZW5kaW5nIHByb3Bvc2FsIHRvIGNhbmNlbC4AAAAAABVjYW5jZWxfYWRtaW5fdHJhbnNmZXIAAAAAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAGNSZXR1cm5zIHRoZSBwZW5kaW5nIGFkbWluIGFkZHJlc3MsIG9yIGBOb25lYCBpZiBubyB0cmFuc2ZlciBpcyBwZW5kaW5nIG9yCnRoZSBwcm9wb3NhbCBoYXMgZXhwaXJlZC4AAAAAEWdldF9wZW5kaW5nX2FkbWluAAAAAAAAAAAAAAEAAAPoAAAAEw==",
        "AAAAAAAAARpQYXVzZSBvciB1bnBhdXNlIHRoZSBjb250cmFjdC4KCldoZW4gcGF1c2VkLCBgY2xhaW1gIGFuZCBgY2xhd2JhY2tgIChpbmNsdWRpbmcgYHBhcnRpYWxfY2xhd2JhY2tgKSBhcmUKcmVqZWN0ZWQgd2l0aCBgQ29udHJhY3RQYXVzZWRgLiBSZWFkLW9ubHkgZnVuY3Rpb25zIGFuZCBhZG1pbiBnb3Zlcm5hbmNlCmZ1bmN0aW9ucyAoYHNldF9hZG1pbmAsIGBidW1wX3R0bGAsIGBzZXRfcGF1c2VkYCkgcmVtYWluIGF2YWlsYWJsZS4KCk9ubHkgdGhlIGN1cnJlbnQgYWRtaW4gbWF5IGNhbGwgdGhpcy4AAAAAAApzZXRfcGF1c2VkAAAAAAABAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAADNSZXR1cm5zIGB0cnVlYCBpZiB0aGUgY29udHJhY3QgaXMgY3VycmVudGx5IHBhdXNlZC4AAAAACWlzX3BhdXNlZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAACVSZXR1cm5zIHRoZSBjdXJyZW50IGNvbnRyYWN0IHZlcnNpb24uAAAAAAAAC2dldF92ZXJzaW9uAAAAAAAAAAABAAAABA==",
        "AAAAAAAAAIdNYXJrcyB0aGUgY29udHJhY3QgYXMgdXBncmFkZWQgdG8gYSBuZXcgdmVyc2lvbiAoYWRtaW4gb25seSkuClVzZWQgZm9yIHRyYWNraW5nIGNvbnRyYWN0IHN0YXRlIGV2b2x1dGlvbiBhbmQgZW5hYmxpbmcgc3RhdGUgbWlncmF0aW9ucy4AAAAADG1hcmtfdXBncmFkZQAAAAEAAAAAAAAAC25ld192ZXJzaW9uAAAAAAQAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAKZDbGFpbXMgYWxsIGN1cnJlbnRseSB2ZXN0ZWQgYW5kIHVuY2xhaW1lZCB0b2tlbnMgZm9yIHRoZSBiZW5lZmljaWFyeS4KClRoZSBiZW5lZmljaWFyeSBtdXN0IGF1dGhvcml6ZSB0aGUgY2FsbC4gSWYgbm8gbmV3IHRva2VucyBoYXZlIHZlc3RlZCwKdGhlIGZ1bmN0aW9uIGlzIGEgbm8tb3AuAAAAAAAFY2xhaW0AAAAAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAANQ29udHJhY3RFcnJvcgAAAA==",
        "AAAAAAAAAMNUZXJtaW5hdGVzIGZ1dHVyZSB2ZXN0aW5nIGFuZCByZXR1cm5zIHVudmVzdGVkIHRva2VucyB0byB0aGUgY2xhd2JhY2sgYWRtaW4uCgpBbHJlYWR5IHZlc3RlZCBidXQgdW5jbGFpbWVkIHRva2VucyByZW1haW4gaW4gZXNjcm93IGZvciB0aGUgYmVuZWZpY2lhcnkuClRoZSBjbGF3YmFjayBhZG1pbiBtdXN0IGF1dGhvcml6ZSB0aGUgY2FsbC4AAAAACGNsYXdiYWNrAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAASRDbGF3YmFjayBhIHNwZWNpZmljIGFtb3VudCBvZiB1bnZlc3RlZCB0b2tlbnMgd2l0aG91dCB0ZXJtaW5hdGluZyB0aGUgZ3JhbnQuCgpUaGlzIGFsbG93cyB0aGUgY2xhd2JhY2sgYWRtaW4gdG8gcmVkdWNlIHRoZSBncmFudCBzaXplIHdoaWxlIGtlZXBpbmcKdGhlIHZlc3Rpbmcgc2NoZWR1bGUgYWN0aXZlLiBUaGUgYW1vdW50IG11c3Qgbm90IHJlZHVjZSB0aGUgdG90YWwgYmVsb3cKd2hhdCBoYXMgYWxyZWFkeSBiZWVuIGNsYWltZWQuIFJlcXVpcmVzIHRoZSBjbGF3YmFjayBhZG1pbiB0byBhdXRob3JpemUuAAAAEHBhcnRpYWxfY2xhd2JhY2sAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAOFFeHRlbmRzIHRoZSB2ZXN0aW5nIGR1cmF0aW9uIGJ5IGBhZGRpdGlvbmFsX3NlY29uZHNgLgoKVGhpcyBhbGxvd3MgdGhlIGNsYXdiYWNrIGFkbWluIHRvIHByb2xvbmcgdGhlIHZlc3RpbmcgcGVyaW9kIHdpdGhvdXQKY2hhbmdpbmcgdGhlIGNsaWZmLiBPbmx5IGNhbGxhYmxlIHdoaWxlIHRoZSBncmFudCBpcyBhY3RpdmUuIFRoZQphZGRpdGlvbmFsIHNlY29uZHMgbXVzdCBiZSBwb3NpdGl2ZS4AAAAAAAAOZXh0ZW5kX3Zlc3RpbmcAAAAAAAEAAAAAAAAAEmFkZGl0aW9uYWxfc2Vjb25kcwAAAAAABgAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAENSZXR1cm5zIHRoZSBhbW91bnQgdGhhdCBoYXMgdmVzdGVkIGF0IHRoZSBjdXJyZW50IGxlZGdlciB0aW1lc3RhbXAuAAAAABFnZXRfdmVzdGVkX2Ftb3VudAAAAAAAAAAAAAABAAAACw==",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBhbW91bnQgdGhhdCBpcyB2ZXN0ZWQgYW5kIG5vdCB5ZXQgY2xhaW1lZC4AAAAAABRnZXRfY2xhaW1hYmxlX2Ftb3VudAAAAAAAAAABAAAACw==",
        "AAAAAAAAAClSZXR1cm5zIHRoZSBjdXJyZW50IGVzY3JvdyBjb25maWd1cmF0aW9uLgAAAAAAAApnZXRfY29uZmlnAAAAAAAAAAAAAQAAB9AAAAANVmVzdGluZ0NvbmZpZwAAAA==",
        "AAAAAAAAAMpSZXR1cm5zIHRoZSBhbW91bnQgc3RpbGwgaGVsZCBieSB0aGUgZXNjcm93IGNvbnRyYWN0IGZvciB0aGlzIGdyYW50LgoKVGhpcyBpbmNsdWRlcyB2ZXN0ZWQtYnV0LXVuY2xhaW1lZCB0b2tlbnMgYW5kLCB3aGlsZSB0aGUgZ3JhbnQgaXMgYWN0aXZlLApmdXR1cmUgdW52ZXN0ZWQgdG9rZW5zLiBJdCBuZXZlciByZXR1cm5zIGEgbmVnYXRpdmUgdmFsdWUuAAAAAAARZ2V0X2xvY2tlZF9hbW91bnQAAAAAAAAAAAAAAQAAAAs=",
        "AAAAAAAAAEtSZXR1cm5zIHRoZSB2ZXN0ZWQgYW1vdW50IGF0IGFuIGFyYml0cmFyeSB0aW1lc3RhbXAgd2l0aG91dCBjaGFuZ2luZyBzdGF0ZS4AAAAAFXByZXZpZXdfdmVzdGVkX2Ftb3VudAAAAAAAAAEAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAABAAAACw==",
        "AAAAAAAAAEZSZXR1cm5zIGN1cnJlbnQgdmVzdGluZyBwcm9ncmVzcyBpbiBiYXNpcyBwb2ludHMgd2hlcmUgMTBfMDAwIGlzIDEwMCUuAAAAAAAYZ2V0X3Zlc3RpbmdfcHJvZ3Jlc3NfYnBzAAAAAAAAAAEAAAAE",
        "AAAAAAAAAEFSZXR1cm5zIGEgY29tcGFjdCByZWFkLW9ubHkgc25hcHNob3Qgb2YgdGhlIGN1cnJlbnQgZXNjcm93IHN0YXRlLgAAAAAAABRnZXRfdmVzdGluZ19zbmFwc2hvdAAAAAAAAAABAAAH0AAAAA9WZXN0aW5nU25hcHNob3QA",
        "AAAAAAAAAMpUcmFuc2ZlcnMgdGhlIHZlc3RpbmcgZ3JhbnQgdG8gYSBuZXcgYmVuZWZpY2lhcnkgYWRkcmVzcy4gT25seSB0aGUKYGNsYXdiYWNrX2FkbWluYCBtYXkgY2FsbCB0aGlzIChlLmcuIHRvIGhhbmRsZSBhY2NvdW50IG1pZ3JhdGlvbikuClRoZSBuZXcgYmVuZWZpY2lhcnkgaW5oZXJpdHMgYWxsIHVuY2xhaW1lZCB2ZXN0ZWQgYW5kIGZ1dHVyZSB0b2tlbnMuAAAAAAAUdHJhbnNmZXJfYmVuZWZpY2lhcnkAAAABAAAAAAAAAA9uZXdfYmVuZWZpY2lhcnkAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAADUNvbnRyYWN0RXJyb3IAAAA=",
        "AAAAAAAAAeZJbml0aWF0ZXMgYSB0d28tcGhhc2UgYmVuZWZpY2lhcnkgdHJhbnNmZXIuIE9ubHkgdGhlIGN1cnJlbnQKYmVuZWZpY2lhcnkgb3IgdGhlIGNvbnRyYWN0IGFkbWluIG1heSBjYWxsIHRoaXMuICBUaGUgY2FsbGVyCnBhc3NlcyB0aGVpciBhZGRyZXNzIGZvciBhdXRoZW50aWNhdGlvbjsgdGhlIGNvbnRyYWN0IHZlcmlmaWVzCml0IG1hdGNoZXMgZWl0aGVyIHRoZSBjdXJyZW50IGJlbmVmaWNpYXJ5IG9yIHRoZSBhZG1pbi4KVGhlIG5ldyBiZW5lZmljaWFyeSBtdXN0IGNhbGwgYGFjY2VwdF9iZW5lZmljaWFyeV90cmFuc2ZlcmAgdG8gZmluYWxpemUuCgpXaGlsZSBhIHRyYW5zZmVyIGlzIHBlbmRpbmcsIG5vIG5ldyB0cmFuc2ZlciBtYXkgYmUgaW5pdGlhdGVkCihgVHJhbnNmZXJBbHJlYWR5UGVuZGluZ2ApLiBUaGUgY3VycmVudCBiZW5lZmljaWFyeSBtYXkgY2FuY2VsCmF0IGFueSB0aW1lIHZpYSBgY2FuY2VsX2JlbmVmaWNpYXJ5X3RyYW5zZmVyYC4AAAAAAB1pbml0aWF0ZV9iZW5lZmljaWFyeV90cmFuc2ZlcgAAAAAAAAIAAAAAAAAABmNhbGxlcgAAAAAAEwAAAAAAAAAPbmV3X2JlbmVmaWNpYXJ5AAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAALNGaW5hbGl6ZXMgYSBwZW5kaW5nIGJlbmVmaWNpYXJ5IHRyYW5zZmVyLiAgVGhlIG5ldyBiZW5lZmljaWFyeSBtdXN0CmF1dGhvcml6ZSB0aGlzIGNhbGwuICBBZnRlciBhY2NlcHRhbmNlIHRoZSB2ZXN0aW5nIGdyYW50IGlzIGZ1bGx5CnRyYW5zZmVycmVkIGFuZCB0aGUgcGVuZGluZyBzdGF0ZSBpcyBjbGVhcmVkLgAAAAAbYWNjZXB0X2JlbmVmaWNpYXJ5X3RyYW5zZmVyAAAAAAAAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAKZDYW5jZWxzIGEgcGVuZGluZyBiZW5lZmljaWFyeSB0cmFuc2Zlci4gIE9ubHkgdGhlIGN1cnJlbnQgYmVuZWZpY2lhcnkKbWF5IGNhbGwgdGhpcy4gIFRoZSBwZW5kaW5nIHN0YXRlIGlzIGNsZWFyZWQgYW5kIHRoZSBncmFudCByZW1haW5zCndpdGggdGhlIGN1cnJlbnQgYmVuZWZpY2lhcnkuAAAAAAAbY2FuY2VsX2JlbmVmaWNpYXJ5X3RyYW5zZmVyAAAAAAAAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAAFpFeHRlbmRzIFRUTCBmb3IgdGhlIHZlc3RpbmcgY29uZmlndXJhdGlvbiBhbmQgYWRtaW4gZW50cmllcy4KT25seSB0aGUgYWRtaW4gbWF5IGNhbGwgdGhpcy4AAAAAAAhidW1wX3R0bAAAAAAAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA",
        "AAAAAAAAADlSZXR1cm5zIHRoZSBsZWRnZXIgc2VxdWVuY2Ugb2YgdGhlIGxhc3Qgc3VjY2Vzc2Z1bCBjbGFpbS4AAAAAAAAVZ2V0X2xhc3RfY2xhaW1fbGVkZ2VyAAAAAAAAAAAAAAEAAAAE",
        "AAAAAAAAADxSZXR1cm5zIHRoZSBsZWRnZXIgc2VxdWVuY2Ugb2YgdGhlIGxhc3Qgc3VjY2Vzc2Z1bCBjbGF3YmFjay4AAAAYZ2V0X2xhc3RfY2xhd2JhY2tfbGVkZ2VyAAAAAAAAAAEAAAAE",
        "AAAAAAAAATRBZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyB0aGUgc3RvcmVkIGBTdGF0ZVZlcnNpb25gIHRvIGB0b192ZXJzaW9uYCwgcnVubmluZyBhbnkKdmVyc2lvbi1zcGVjaWZpYyBkYXRhIHRyYW5zZm9ybWF0aW9ucyBpbiBiZXR3ZWVuLiAgQ2FsbGVycyBtdXN0IGJlCnRoZSBjb250cmFjdCBhZG1pbi4gIERvd25ncmFkZXMgKHRvX3ZlcnNpb24g4omkIGN1cnJlbnQpIGFyZSByZWplY3RlZApiZWNhdXNlIHJld2luZGluZyBzY2hlbWEgY2hhbmdlcyB3b3VsZCBjb3JydXB0IHN0YXRlLgAAAAdtaWdyYXRlAAAAAAEAAAAAAAAACnRvX3ZlcnNpb24AAAAAAAQAAAABAAAD6QAAA+0AAAAAAAAH0AAAAA1Db250cmFjdEVycm9yAAAA" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        initialize: this.txFromJSON<Result<void>>,
        set_admin: this.txFromJSON<Result<void>>,
        get_admin: this.txFromJSON<Result<string>>,
        propose_admin_transfer: this.txFromJSON<Result<void>>,
        accept_admin_transfer: this.txFromJSON<Result<void>>,
        cancel_admin_transfer: this.txFromJSON<Result<void>>,
        get_pending_admin: this.txFromJSON<Option<string>>,
        set_paused: this.txFromJSON<Result<void>>,
        is_paused: this.txFromJSON<boolean>,
        get_version: this.txFromJSON<u32>,
        mark_upgrade: this.txFromJSON<Result<void>>,
        claim: this.txFromJSON<Result<void>>,
        clawback: this.txFromJSON<Result<void>>,
        partial_clawback: this.txFromJSON<Result<void>>,
        extend_vesting: this.txFromJSON<Result<void>>,
        get_vested_amount: this.txFromJSON<i128>,
        get_claimable_amount: this.txFromJSON<i128>,
        get_config: this.txFromJSON<VestingConfig>,
        get_locked_amount: this.txFromJSON<i128>,
        preview_vested_amount: this.txFromJSON<i128>,
        get_vesting_progress_bps: this.txFromJSON<u32>,
        get_vesting_snapshot: this.txFromJSON<VestingSnapshot>,
        transfer_beneficiary: this.txFromJSON<Result<void>>,
        initiate_beneficiary_transfer: this.txFromJSON<Result<void>>,
        accept_beneficiary_transfer: this.txFromJSON<Result<void>>,
        cancel_beneficiary_transfer: this.txFromJSON<Result<void>>,
        bump_ttl: this.txFromJSON<Result<void>>,
        get_last_claim_ledger: this.txFromJSON<u32>,
        get_last_clawback_ledger: this.txFromJSON<u32>,
        migrate: this.txFromJSON<Result<void>>
  }
}
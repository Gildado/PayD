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




export const RevenueSplitError = {
  1: {message:"AlreadyInitialized"},
  2: {message:"ZeroRecipients"},
  3: {message:"ZeroBasisPoints"},
  4: {message:"DuplicateRecipient"},
  5: {message:"BasisPointsSumMismatch"},
  6: {message:"LedgerReplayDetected"},
  7: {message:"UnauthorizedDistribution"},
  8: {message:"ContractPaused"},
  9: {message:"UnsupportedAsset"},
  /**
   * Admin or Recipients storage entry is missing; contract may not be initialized.
   */
  10: {message:"NotInitialized"},
  /**
   * Accumulated basis-points sum overflowed u32 during share validation.
   */
  11: {message:"ShareOverflow"},
  /**
   * Distribution or preview amount must not be negative.
   */
  12: {message:"InvalidAmount"},
  13: {message:"NotProposedAdmin"},
  14: {message:"NoPendingAdminTransfer"},
  15: {message:"InvalidCircuitConfig"},
  16: {message:"CircuitOpen"},
  17: {message:"CircuitHalfOpenProbeInFlight"},
  18: {message:"InvalidCircuitState"},
  19: {message:"UpgradeVersionUnchanged"},
  /**
   * Distribution math overflowed i128 while computing recipient amounts or totals.
   */
  20: {message:"ArithmeticOverflow"},
  /**
   * Distribution amount exceeds the configured maximum.
   */
  21: {message:"AmountTooLarge"},
  22: {message:"AdminTransferExpired"}
}















export type DataKey = {tag: "Admin", values: void} | {tag: "Recipients", values: void} | {tag: "LastDistributeLedger", values: void} | {tag: "TotalDistributed", values: readonly [string]} | {tag: "Paused", values: void} | {tag: "DistributionCount", values: void} | {tag: "SupportedAssets", values: void} | {tag: "StateVersion", values: void} | {tag: "PendingAdmin", values: void} | {tag: "CircuitState", values: void} | {tag: "CircuitConfig", values: void} | {tag: "CircuitMetrics", values: void} | {tag: "HalfOpenProbeLedger", values: void} | {tag: "ContractVersion", values: void} | {tag: "UpgradeHistory", values: void} | {tag: "MaxDistributionAmount", values: void};


export interface RecipientShare {
  basis_points: u32;
  destination: string;
}


export interface DistributionPreview {
  amount: i128;
  basis_points: u32;
  destination: string;
}

export enum CircuitState {
  Closed = 0,
  Open = 1,
  HalfOpen = 2,
}


export interface CircuitConfig {
  failure_threshold: u32;
  recovery_cooldown_seconds: u64;
}


export interface CircuitMetrics {
  consecutive_failures: u32;
  last_failure_timestamp: u64;
  last_state_change_timestamp: u64;
  total_failures: u64;
  total_successes: u64;
}


export interface UpgradeRecord {
  admin: string;
  ledger_sequence: u32;
  new_version: string;
  previous_version: string;
  timestamp: u64;
}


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
   * Construct and simulate a init transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Initializes the contract with an admin and the initial recipient split.
   */
  init: ({admin, shares}: {admin: string, shares: Array<RecipientShare>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a deployed_version transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the deployed semantic version tracked in contract storage.
   */
  deployed_version: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a upgrade_history transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the upgrade audit trail.
   */
  upgrade_history: (options?: MethodOptions) => Promise<AssembledTransaction<Array<UpgradeRecord>>>

  /**
   * Construct and simulate a mark_upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records an admin-authorized contract implementation upgrade.
   */
  mark_upgrade: ({new_version}: {new_version: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the current admin address.
   */
  get_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Result<string>>>

  /**
   * Construct and simulate a get_recipients transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the currently configured recipient split.
   */
  get_recipients: (options?: MethodOptions) => Promise<AssembledTransaction<Array<RecipientShare>>>

  /**
   * Construct and simulate a preview_distribution transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Previews how an incoming amount would be distributed across recipients.
   */
  preview_distribution: ({amount}: {amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Array<DistributionPreview>>>>

  /**
   * Construct and simulate a set_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Allows the current admin to set a new admin.
   */
  set_admin: ({new_admin}: {new_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  propose_admin_transfer: ({proposed_admin}: {proposed_admin: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a accept_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  accept_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  cancel_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_pending_admin transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_pending_admin: (options?: MethodOptions) => Promise<AssembledTransaction<Option<string>>>

  /**
   * Construct and simulate a get_pending_admin_transfer transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_pending_admin_transfer: (options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingAdminTransfer>>>

  /**
   * Construct and simulate a update_recipients transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Updates the recipient splits dynamically (admin only).
   */
  update_recipients: ({new_shares}: {new_shares: Array<RecipientShare>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pauses or unpauses the contract (admin only).
   * 
   * While paused, all `distribute` calls are rejected. Administrative
   * functions (`set_admin`, `update_recipients`, `bump_ttl`) remain
   * available so that the contract can be restored to a healthy state.
   */
  set_paused: ({paused}: {paused: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns `true` if the contract is currently paused.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a configure_circuit_breaker transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Updates the automatic circuit breaker thresholds (admin only).
   */
  configure_circuit_breaker: ({failure_threshold, recovery_cooldown_seconds}: {failure_threshold: u32, recovery_cooldown_seconds: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_circuit_config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_circuit_config: (options?: MethodOptions) => Promise<AssembledTransaction<CircuitConfig>>

  /**
   * Construct and simulate a get_circuit_state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_circuit_state: (options?: MethodOptions) => Promise<AssembledTransaction<CircuitState>>

  /**
   * Construct and simulate a get_circuit_metrics transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_circuit_metrics: (options?: MethodOptions) => Promise<AssembledTransaction<CircuitMetrics>>

  /**
   * Construct and simulate a force_circuit_state transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Forces the circuit state for operational override (admin only).
   */
  force_circuit_state: ({state}: {state: CircuitState}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a record_circuit_failure transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin hook for off-chain monitors to feed failed distribution attempts
   * that reverted outside contract control, such as token transfer panics.
   */
  record_circuit_failure: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_distribution_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the total number of completed distributions.
   */
  get_distribution_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a set_max_distribution_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_max_distribution_amount: ({max_amount}: {max_amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_max_distribution_amount transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_max_distribution_amount: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a add_supported_asset transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds a token asset to the supported-asset allowlist (admin only).
   * 
   * An empty allowlist preserves legacy behavior and accepts any token.
   * Once at least one asset is added, `distribute` only accepts listed
   * assets.
   */
  add_supported_asset: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a remove_supported_asset transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Removes a token asset from the supported-asset allowlist (admin only).
   */
  remove_supported_asset: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_supported_assets transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the configured supported token assets.
   * 
   * An empty list means the legacy open policy is active.
   */
  get_supported_assets: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a is_asset_supported transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns whether `token` is currently distributable.
   */
  is_asset_supported: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a distribute transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Distributes a specific token amount from a sender to the listed recipients based on their shares.
   * 
   * ### Algorithm: Basis Points Distribution
   * - Each recipient receives a portion calculated as: `(amount * basis_points) / 10000`.
   * - **Precision & Security**: Each recipient receives strictly their floor-rounded share.
   * To prevent gameable dust-siphoning exploits (where a final recipient with minimal basis
   * points absorbs remainder dust from micro-transactions at scale), any division remainder
   * is NOT absorbed by the final recipient; instead it remains safely in the sender's account.
   * 
   * ### Requirements
   * - `from` must authorize the transaction.
   * - Contract must not be paused (circuit breaker).
   * - Must be the only distribution in this ledger (replay protection).
   */
  distribute: ({token, from, amount}: {token: string, from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_last_distribute_ledger transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the ledger sequence of the last successful distribution.
   */
  get_last_distribute_ledger: (options?: MethodOptions) => Promise<AssembledTransaction<u32>>

  /**
   * Construct and simulate a get_total_distributed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Returns the cumulative amount of a given token that has been distributed
   * through this contract since deployment.
   */
  get_total_distributed: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a bump_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Extends TTL for all critical contract state (admin only).
   */
  bump_ttl: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a migrate transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin-only state migration entrypoint (Issue #1755).
   * 
   * Advances `StateVersion` in persistent storage to `to_version`.
   * Rejects downgrades, no-ops, and versions beyond the compiled constant.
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
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAAEVJldmVudWVTcGxpdEVycm9yAAAAAAAAFgAAAAAAAAASQWxyZWFkeUluaXRpYWxpemVkAAAAAAABAAAAAAAAAA5aZXJvUmVjaXBpZW50cwAAAAAAAgAAAAAAAAAPWmVyb0Jhc2lzUG9pbnRzAAAAAAMAAAAAAAAAEkR1cGxpY2F0ZVJlY2lwaWVudAAAAAAABAAAAAAAAAAWQmFzaXNQb2ludHNTdW1NaXNtYXRjaAAAAAAABQAAAAAAAAAUTGVkZ2VyUmVwbGF5RGV0ZWN0ZWQAAAAGAAAAAAAAABhVbmF1dGhvcml6ZWREaXN0cmlidXRpb24AAAAHAAAAAAAAAA5Db250cmFjdFBhdXNlZAAAAAAACAAAAAAAAAAQVW5zdXBwb3J0ZWRBc3NldAAAAAkAAABOQWRtaW4gb3IgUmVjaXBpZW50cyBzdG9yYWdlIGVudHJ5IGlzIG1pc3Npbmc7IGNvbnRyYWN0IG1heSBub3QgYmUgaW5pdGlhbGl6ZWQuAAAAAAAOTm90SW5pdGlhbGl6ZWQAAAAAAAoAAABEQWNjdW11bGF0ZWQgYmFzaXMtcG9pbnRzIHN1bSBvdmVyZmxvd2VkIHUzMiBkdXJpbmcgc2hhcmUgdmFsaWRhdGlvbi4AAAANU2hhcmVPdmVyZmxvdwAAAAAAAAsAAAA0RGlzdHJpYnV0aW9uIG9yIHByZXZpZXcgYW1vdW50IG11c3Qgbm90IGJlIG5lZ2F0aXZlLgAAAA1JbnZhbGlkQW1vdW50AAAAAAAADAAAAAAAAAAQTm90UHJvcG9zZWRBZG1pbgAAAA0AAAAAAAAAFk5vUGVuZGluZ0FkbWluVHJhbnNmZXIAAAAAAA4AAAAAAAAAFEludmFsaWRDaXJjdWl0Q29uZmlnAAAADwAAAAAAAAALQ2lyY3VpdE9wZW4AAAAAEAAAAAAAAAAcQ2lyY3VpdEhhbGZPcGVuUHJvYmVJbkZsaWdodAAAABEAAAAAAAAAE0ludmFsaWRDaXJjdWl0U3RhdGUAAAAAEgAAAAAAAAAXVXBncmFkZVZlcnNpb25VbmNoYW5nZWQAAAAAEwAAAE5EaXN0cmlidXRpb24gbWF0aCBvdmVyZmxvd2VkIGkxMjggd2hpbGUgY29tcHV0aW5nIHJlY2lwaWVudCBhbW91bnRzIG9yIHRvdGFscy4AAAAAABJBcml0aG1ldGljT3ZlcmZsb3cAAAAAABQAAAAzRGlzdHJpYnV0aW9uIGFtb3VudCBleGNlZWRzIHRoZSBjb25maWd1cmVkIG1heGltdW0uAAAAAA5BbW91bnRUb29MYXJnZQAAAAAAFQAAAAAAAAAUQWRtaW5UcmFuc2ZlckV4cGlyZWQAAAAW",
        "AAAABQAAADVFbWl0dGVkIHdoZW4gYSBkaXN0cmlidXRpb24gaXMgZXhlY3V0ZWQgc3VjY2Vzc2Z1bGx5LgAAAAAAAAAAAAAQRGlzdHJpYnV0ZWRFdmVudAAAAAEAAAARZGlzdHJpYnV0ZWRfZXZlbnQAAAAAAAAEAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAAAAAADHRvdGFsX2Ftb3VudAAAAAsAAAAAAAAAAAAAAA9yZWNpcGllbnRfY291bnQAAAAABAAAAAAAAAAC",
        "AAAABQAAAEFFbWl0dGVkIHdoZW4gdGhlIGFkbWluIHVwZGF0ZXMgdGhlIHJlY2lwaWVudCBzcGxpdCBjb25maWd1cmF0aW9uLgAAAAAAAAAAAAAWUmVjaXBpZW50c1VwZGF0ZWRFdmVudAAAAAAAAQAAABhyZWNpcGllbnRzX3VwZGF0ZWRfZXZlbnQAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAABAAAAAAAAAA9yZWNpcGllbnRfY291bnQAAAAABAAAAAAAAAAC",
        "AAAABQAAACpFbWl0dGVkIHdoZW4gdGhlIGFkbWluIGFkZHJlc3MgaXMgY2hhbmdlZC4AAAAAAAAAAAARQWRtaW5DaGFuZ2VkRXZlbnQAAAAAAAABAAAAE2FkbWluX2NoYW5nZWRfZXZlbnQAAAAAAgAAAAAAAAAJb2xkX2FkbWluAAAAAAAAEwAAAAEAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAEBFbWl0dGVkIHdoZW4gdGhlIGNvbnRyYWN0IHBhdXNlIHN0YXRlIGNoYW5nZXMgKGNpcmN1aXQgYnJlYWtlcikuAAAAAAAAABZQYXVzZVN0YXRlQ2hhbmdlZEV2ZW50AAAAAAABAAAAGXBhdXNlX3N0YXRlX2NoYW5nZWRfZXZlbnQAAAAAAAACAAAAAAAAAAZwYXVzZWQAAAAAAAEAAAAAAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAGENpcmN1aXRTdGF0ZUNoYW5nZWRFdmVudAAAAAEAAAAbY2lyY3VpdF9zdGF0ZV9jaGFuZ2VkX2V2ZW50AAAAAAQAAAAAAAAADnByZXZpb3VzX3N0YXRlAAAAAAfQAAAADENpcmN1aXRTdGF0ZQAAAAAAAAAAAAAACW5ld19zdGF0ZQAAAAAAB9AAAAAMQ2lyY3VpdFN0YXRlAAAAAAAAAAAAAAAGcmVhc29uAAAAAAARAAAAAAAAAAAAAAAJdGltZXN0YW1wAAAAAAAABgAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAGUNpcmN1aXRDb25maWdVcGRhdGVkRXZlbnQAAAAAAAABAAAAHGNpcmN1aXRfY29uZmlnX3VwZGF0ZWRfZXZlbnQAAAADAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAAAAAABFmYWlsdXJlX3RocmVzaG9sZAAAAAAAAAQAAAAAAAAAAAAAABlyZWNvdmVyeV9jb29sZG93bl9zZWNvbmRzAAAAAAAABgAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAGkNpcmN1aXRNZXRyaWNzVXBkYXRlZEV2ZW50AAAAAAABAAAAHWNpcmN1aXRfbWV0cmljc191cGRhdGVkX2V2ZW50AAAAAAAABAAAAAAAAAAFc3RhdGUAAAAAAAfQAAAADENpcmN1aXRTdGF0ZQAAAAAAAAAAAAAAFGNvbnNlY3V0aXZlX2ZhaWx1cmVzAAAABAAAAAAAAAAAAAAADnRvdGFsX2ZhaWx1cmVzAAAAAAAGAAAAAAAAAAAAAAAPdG90YWxfc3VjY2Vzc2VzAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAF1ZlcnNpb25Jbml0aWFsaXplZEV2ZW50AAAAAAEAAAAZdmVyc2lvbl9pbml0aWFsaXplZF9ldmVudAAAAAAAAAIAAAAAAAAAB3ZlcnNpb24AAAAAEAAAAAAAAAAAAAAACXRpbWVzdGFtcAAAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAFUNvbnRyYWN0VXBncmFkZWRFdmVudAAAAAAAAAEAAAAXY29udHJhY3RfdXBncmFkZWRfZXZlbnQAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAQcHJldmlvdXNfdmVyc2lvbgAAABAAAAAAAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAAAAAAAAPbGVkZ2VyX3NlcXVlbmNlAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAADVFbWl0dGVkIHdoZW4gYW4gYWRtaW4gYWRkcyBzdXBwb3J0IGZvciBhIHRva2VuIGFzc2V0LgAAAAAAAAAAAAATQXNzZXRTdXBwb3J0ZWRFdmVudAAAAAABAAAAFWFzc2V0X3N1cHBvcnRlZF9ldmVudAAAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAC",
        "AAAABQAAADhFbWl0dGVkIHdoZW4gYW4gYWRtaW4gcmVtb3ZlcyBzdXBwb3J0IGZvciBhIHRva2VuIGFzc2V0LgAAAAAAAAARQXNzZXRSZW1vdmVkRXZlbnQAAAAAAAABAAAAE2Fzc2V0X3JlbW92ZWRfZXZlbnQAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAI=",
        "AAAABQAAAAAAAAAAAAAAGkFkbWluVHJhbnNmZXJQcm9wb3NlZEV2ZW50AAAAAAABAAAAHWFkbWluX3RyYW5zZmVyX3Byb3Bvc2VkX2V2ZW50AAAAAAAAAgAAAAAAAAANY3VycmVudF9hZG1pbgAAAAAAABMAAAAAAAAAAAAAAA5wcm9wb3NlZF9hZG1pbgAAAAAAEwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAGkFkbWluVHJhbnNmZXJBY2NlcHRlZEV2ZW50AAAAAAABAAAAHWFkbWluX3RyYW5zZmVyX2FjY2VwdGVkX2V2ZW50AAAAAAAAAgAAAAAAAAAJb2xkX2FkbWluAAAAAAAAEwAAAAAAAAAAAAAACW5ld19hZG1pbgAAAAAAABMAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAG0FkbWluVHJhbnNmZXJDYW5jZWxsZWRFdmVudAAAAAABAAAAHmFkbWluX3RyYW5zZmVyX2NhbmNlbGxlZF9ldmVudAAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAAAAAAPY2FuY2VsbGVkX2FkbWluAAAAABMAAAAAAAAAAg==",
        "AAAAAgAAAAAAAAAAAAAAB0RhdGFLZXkAAAAAEAAAAAAAAAAAAAAABUFkbWluAAAAAAAAAAAAAAAAAAAKUmVjaXBpZW50cwAAAAAAAAAAAEZUcmFja3MgdGhlIGxhc3QgbGVkZ2VyIHNlcXVlbmNlIGluIHdoaWNoIGEgZGlzdHJpYnV0aW9uIHdhcyBwcm9jZXNzZWQuAAAAAAAUTGFzdERpc3RyaWJ1dGVMZWRnZXIAAAABAAAAMEN1bXVsYXRpdmUgYW1vdW50IGRpc3RyaWJ1dGVkIHBlciB0b2tlbiBhZGRyZXNzLgAAABBUb3RhbERpc3RyaWJ1dGVkAAAAAQAAABMAAAAAAAAARUNpcmN1aXQgYnJlYWtlciBmbGFnIOKAlCB3aGVuIHRydWUgYWxsIGRpc3RyaWJ1dGUgY2FsbHMgYXJlIHJlamVjdGVkLgAAAAAAAAZQYXVzZWQAAAAAAAAAAAAsQ3VtdWxhdGl2ZSBjb3VudCBvZiBjb21wbGV0ZWQgZGlzdHJpYnV0aW9ucy4AAAARRGlzdHJpYnV0aW9uQ291bnQAAAAAAAAAAAAAMU9wdGlvbmFsIGFkbWluLW1hbmFnZWQgYWxsb3dsaXN0IG9mIHRva2VuIGFzc2V0cy4AAAAAAAAPU3VwcG9ydGVkQXNzZXRzAAAAAAAAAAAAAAAADFN0YXRlVmVyc2lvbgAAAAAAAAAAAAAADFBlbmRpbmdBZG1pbgAAAAAAAAAAAAAADENpcmN1aXRTdGF0ZQAAAAAAAAAAAAAADUNpcmN1aXRDb25maWcAAAAAAAAAAAAAAAAAAA5DaXJjdWl0TWV0cmljcwAAAAAAAAAAAAAAAAATSGFsZk9wZW5Qcm9iZUxlZGdlcgAAAAAAAAAAAAAAAA9Db250cmFjdFZlcnNpb24AAAAAAAAAAAAAAAAOVXBncmFkZUhpc3RvcnkAAAAAAAAAAAA7QWRtaW4tY29uZmlndXJhYmxlIGNlaWxpbmcgb24gYSBzaW5nbGUgZGlzdHJpYnV0aW9uIGFtb3VudC4AAAAAFU1heERpc3RyaWJ1dGlvbkFtb3VudAAAAA==",
        "AAAAAQAAAAAAAAAAAAAADlJlY2lwaWVudFNoYXJlAAAAAAACAAAAAAAAAAxiYXNpc19wb2ludHMAAAAEAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAAT",
        "AAAAAQAAAAAAAAAAAAAAE0Rpc3RyaWJ1dGlvblByZXZpZXcAAAAAAwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAxiYXNpc19wb2ludHMAAAAEAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAAT",
        "AAAAAwAAAAAAAAAAAAAADENpcmN1aXRTdGF0ZQAAAAMAAAAAAAAABkNsb3NlZAAAAAAAAAAAAAAAAAAET3BlbgAAAAEAAAAAAAAACEhhbGZPcGVuAAAAAg==",
        "AAAAAQAAAAAAAAAAAAAADUNpcmN1aXRDb25maWcAAAAAAAACAAAAAAAAABFmYWlsdXJlX3RocmVzaG9sZAAAAAAAAAQAAAAAAAAAGXJlY292ZXJ5X2Nvb2xkb3duX3NlY29uZHMAAAAAAAAG",
        "AAAAAQAAAAAAAAAAAAAADkNpcmN1aXRNZXRyaWNzAAAAAAAFAAAAAAAAABRjb25zZWN1dGl2ZV9mYWlsdXJlcwAAAAQAAAAAAAAAFmxhc3RfZmFpbHVyZV90aW1lc3RhbXAAAAAAAAYAAAAAAAAAG2xhc3Rfc3RhdGVfY2hhbmdlX3RpbWVzdGFtcAAAAAAGAAAAAAAAAA50b3RhbF9mYWlsdXJlcwAAAAAABgAAAAAAAAAPdG90YWxfc3VjY2Vzc2VzAAAAAAY=",
        "AAAAAQAAAAAAAAAAAAAADVVwZ3JhZGVSZWNvcmQAAAAAAAAFAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAAD2xlZGdlcl9zZXF1ZW5jZQAAAAAEAAAAAAAAAAtuZXdfdmVyc2lvbgAAAAAQAAAAAAAAABBwcmV2aW91c192ZXJzaW9uAAAAEAAAAAAAAAAJdGltZXN0YW1wAAAAAAAABg==",
        "AAAAAQAAAAAAAAAAAAAAFFBlbmRpbmdBZG1pblRyYW5zZmVyAAAAAgAAAAAAAAAUZXhwaXJlc19hZnRlcl9sZWRnZXIAAAAEAAAAAAAAAAhwcm9wb3NlZAAAABM=",
        "AAAAAAAAADRSZXR1cm5zIHRoZSBodW1hbi1yZWFkYWJsZSBjb250cmFjdCBuYW1lIChTRVAtMDAzNCkuAAAABG5hbWUAAAAAAAAAAQAAABA=",
        "AAAAAAAAAC9SZXR1cm5zIHRoZSBjb250cmFjdCB2ZXJzaW9uIHN0cmluZyAoU0VQLTAwMzQpLgAAAAAHdmVyc2lvbgAAAAAAAAAAAQAAABA=",
        "AAAAAAAAADZSZXR1cm5zIHRoZSBjb250cmFjdCBhdXRob3IgLyBvcmdhbml6YXRpb24gKFNFUC0wMDM0KS4AAAAAAAZhdXRob3IAAAAAAAAAAAABAAAAEA==",
        "AAAAAAAAAEdJbml0aWFsaXplcyB0aGUgY29udHJhY3Qgd2l0aCBhbiBhZG1pbiBhbmQgdGhlIGluaXRpYWwgcmVjaXBpZW50IHNwbGl0LgAAAAAEaW5pdAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAAGc2hhcmVzAAAAAAPqAAAH0AAAAA5SZWNpcGllbnRTaGFyZQAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAAEJSZXR1cm5zIHRoZSBkZXBsb3llZCBzZW1hbnRpYyB2ZXJzaW9uIHRyYWNrZWQgaW4gY29udHJhY3Qgc3RvcmFnZS4AAAAAABBkZXBsb3llZF92ZXJzaW9uAAAAAAAAAAEAAAAQ",
        "AAAAAAAAACBSZXR1cm5zIHRoZSB1cGdyYWRlIGF1ZGl0IHRyYWlsLgAAAA91cGdyYWRlX2hpc3RvcnkAAAAAAAAAAAEAAAPqAAAH0AAAAA1VcGdyYWRlUmVjb3JkAAAA",
        "AAAAAAAAADxSZWNvcmRzIGFuIGFkbWluLWF1dGhvcml6ZWQgY29udHJhY3QgaW1wbGVtZW50YXRpb24gdXBncmFkZS4AAAAMbWFya191cGdyYWRlAAAAAQAAAAAAAAALbmV3X3ZlcnNpb24AAAAAEAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAACJSZXR1cm5zIHRoZSBjdXJyZW50IGFkbWluIGFkZHJlc3MuAAAAAAAJZ2V0X2FkbWluAAAAAAAAAAAAAAEAAAPpAAAAEwAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAADFSZXR1cm5zIHRoZSBjdXJyZW50bHkgY29uZmlndXJlZCByZWNpcGllbnQgc3BsaXQuAAAAAAAADmdldF9yZWNpcGllbnRzAAAAAAAAAAAAAQAAA+oAAAfQAAAADlJlY2lwaWVudFNoYXJlAAA=",
        "AAAAAAAAAEdQcmV2aWV3cyBob3cgYW4gaW5jb21pbmcgYW1vdW50IHdvdWxkIGJlIGRpc3RyaWJ1dGVkIGFjcm9zcyByZWNpcGllbnRzLgAAAAAUcHJldmlld19kaXN0cmlidXRpb24AAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAA+oAAAfQAAAAE0Rpc3RyaWJ1dGlvblByZXZpZXcAAAAH0AAAABFSZXZlbnVlU3BsaXRFcnJvcgAAAA==",
        "AAAAAAAAACxBbGxvd3MgdGhlIGN1cnJlbnQgYWRtaW4gdG8gc2V0IGEgbmV3IGFkbWluLgAAAAlzZXRfYWRtaW4AAAAAAAABAAAAAAAAAAluZXdfYWRtaW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAWcHJvcG9zZV9hZG1pbl90cmFuc2ZlcgAAAAAAAQAAAAAAAAAOcHJvcG9zZWRfYWRtaW4AAAAAABMAAAABAAAD6QAAA+0AAAAAAAAH0AAAABFSZXZlbnVlU3BsaXRFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAVYWNjZXB0X2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAAAAAAAAVY2FuY2VsX2FkbWluX3RyYW5zZmVyAAAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAAAAAAAARZ2V0X3BlbmRpbmdfYWRtaW4AAAAAAAAAAAAAAQAAA+gAAAAT",
        "AAAAAAAAAAAAAAAaZ2V0X3BlbmRpbmdfYWRtaW5fdHJhbnNmZXIAAAAAAAAAAAABAAAD6AAAB9AAAAAUUGVuZGluZ0FkbWluVHJhbnNmZXI=",
        "AAAAAAAAADZVcGRhdGVzIHRoZSByZWNpcGllbnQgc3BsaXRzIGR5bmFtaWNhbGx5IChhZG1pbiBvbmx5KS4AAAAAABF1cGRhdGVfcmVjaXBpZW50cwAAAAAAAAEAAAAAAAAACm5ld19zaGFyZXMAAAAAA+oAAAfQAAAADlJlY2lwaWVudFNoYXJlAAAAAAABAAAD6QAAA+0AAAAAAAAH0AAAABFSZXZlbnVlU3BsaXRFcnJvcgAAAA==",
        "AAAAAAAAAPNQYXVzZXMgb3IgdW5wYXVzZXMgdGhlIGNvbnRyYWN0IChhZG1pbiBvbmx5KS4KCldoaWxlIHBhdXNlZCwgYWxsIGBkaXN0cmlidXRlYCBjYWxscyBhcmUgcmVqZWN0ZWQuIEFkbWluaXN0cmF0aXZlCmZ1bmN0aW9ucyAoYHNldF9hZG1pbmAsIGB1cGRhdGVfcmVjaXBpZW50c2AsIGBidW1wX3R0bGApIHJlbWFpbgphdmFpbGFibGUgc28gdGhhdCB0aGUgY29udHJhY3QgY2FuIGJlIHJlc3RvcmVkIHRvIGEgaGVhbHRoeSBzdGF0ZS4AAAAACnNldF9wYXVzZWQAAAAAAAEAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAADNSZXR1cm5zIGB0cnVlYCBpZiB0aGUgY29udHJhY3QgaXMgY3VycmVudGx5IHBhdXNlZC4AAAAACWlzX3BhdXNlZAAAAAAAAAAAAAABAAAAAQ==",
        "AAAAAAAAAD5VcGRhdGVzIHRoZSBhdXRvbWF0aWMgY2lyY3VpdCBicmVha2VyIHRocmVzaG9sZHMgKGFkbWluIG9ubHkpLgAAAAAAGWNvbmZpZ3VyZV9jaXJjdWl0X2JyZWFrZXIAAAAAAAACAAAAAAAAABFmYWlsdXJlX3RocmVzaG9sZAAAAAAAAAQAAAAAAAAAGXJlY292ZXJ5X2Nvb2xkb3duX3NlY29uZHMAAAAAAAAGAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAAAAAAAASZ2V0X2NpcmN1aXRfY29uZmlnAAAAAAAAAAAAAQAAB9AAAAANQ2lyY3VpdENvbmZpZwAAAA==",
        "AAAAAAAAAAAAAAARZ2V0X2NpcmN1aXRfc3RhdGUAAAAAAAAAAAAAAQAAB9AAAAAMQ2lyY3VpdFN0YXRl",
        "AAAAAAAAAAAAAAATZ2V0X2NpcmN1aXRfbWV0cmljcwAAAAAAAAAAAQAAB9AAAAAOQ2lyY3VpdE1ldHJpY3MAAA==",
        "AAAAAAAAAD9Gb3JjZXMgdGhlIGNpcmN1aXQgc3RhdGUgZm9yIG9wZXJhdGlvbmFsIG92ZXJyaWRlIChhZG1pbiBvbmx5KS4AAAAAE2ZvcmNlX2NpcmN1aXRfc3RhdGUAAAAAAQAAAAAAAAAFc3RhdGUAAAAAAAfQAAAADENpcmN1aXRTdGF0ZQAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAAI1BZG1pbiBob29rIGZvciBvZmYtY2hhaW4gbW9uaXRvcnMgdG8gZmVlZCBmYWlsZWQgZGlzdHJpYnV0aW9uIGF0dGVtcHRzCnRoYXQgcmV2ZXJ0ZWQgb3V0c2lkZSBjb250cmFjdCBjb250cm9sLCBzdWNoIGFzIHRva2VuIHRyYW5zZmVyIHBhbmljcy4AAAAAAAAWcmVjb3JkX2NpcmN1aXRfZmFpbHVyZQAAAAAAAAAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAADRSZXR1cm5zIHRoZSB0b3RhbCBudW1iZXIgb2YgY29tcGxldGVkIGRpc3RyaWJ1dGlvbnMuAAAAFmdldF9kaXN0cmlidXRpb25fY291bnQAAAAAAAAAAAABAAAABg==",
        "AAAAAAAAAAAAAAAbc2V0X21heF9kaXN0cmlidXRpb25fYW1vdW50AAAAAAEAAAAAAAAACm1heF9hbW91bnQAAAAAAAsAAAABAAAD6QAAA+0AAAAAAAAH0AAAABFSZXZlbnVlU3BsaXRFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAbZ2V0X21heF9kaXN0cmlidXRpb25fYW1vdW50AAAAAAAAAAABAAAACw==",
        "AAAAAAAAANFBZGRzIGEgdG9rZW4gYXNzZXQgdG8gdGhlIHN1cHBvcnRlZC1hc3NldCBhbGxvd2xpc3QgKGFkbWluIG9ubHkpLgoKQW4gZW1wdHkgYWxsb3dsaXN0IHByZXNlcnZlcyBsZWdhY3kgYmVoYXZpb3IgYW5kIGFjY2VwdHMgYW55IHRva2VuLgpPbmNlIGF0IGxlYXN0IG9uZSBhc3NldCBpcyBhZGRlZCwgYGRpc3RyaWJ1dGVgIG9ubHkgYWNjZXB0cyBsaXN0ZWQKYXNzZXRzLgAAAAAAABNhZGRfc3VwcG9ydGVkX2Fzc2V0AAAAAAEAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAPpAAAD7QAAAAAAAAfQAAAAEVJldmVudWVTcGxpdEVycm9yAAAA",
        "AAAAAAAAAEZSZW1vdmVzIGEgdG9rZW4gYXNzZXQgZnJvbSB0aGUgc3VwcG9ydGVkLWFzc2V0IGFsbG93bGlzdCAoYWRtaW4gb25seSkuAAAAAAAWcmVtb3ZlX3N1cHBvcnRlZF9hc3NldAAAAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAAGVSZXR1cm5zIHRoZSBjb25maWd1cmVkIHN1cHBvcnRlZCB0b2tlbiBhc3NldHMuCgpBbiBlbXB0eSBsaXN0IG1lYW5zIHRoZSBsZWdhY3kgb3BlbiBwb2xpY3kgaXMgYWN0aXZlLgAAAAAAABRnZXRfc3VwcG9ydGVkX2Fzc2V0cwAAAAAAAAABAAAD6gAAABM=",
        "AAAAAAAAADNSZXR1cm5zIHdoZXRoZXIgYHRva2VuYCBpcyBjdXJyZW50bHkgZGlzdHJpYnV0YWJsZS4AAAAAEmlzX2Fzc2V0X3N1cHBvcnRlZAAAAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAE=",
        "AAAAAAAAAvREaXN0cmlidXRlcyBhIHNwZWNpZmljIHRva2VuIGFtb3VudCBmcm9tIGEgc2VuZGVyIHRvIHRoZSBsaXN0ZWQgcmVjaXBpZW50cyBiYXNlZCBvbiB0aGVpciBzaGFyZXMuCgojIyMgQWxnb3JpdGhtOiBCYXNpcyBQb2ludHMgRGlzdHJpYnV0aW9uCi0gRWFjaCByZWNpcGllbnQgcmVjZWl2ZXMgYSBwb3J0aW9uIGNhbGN1bGF0ZWQgYXM6IGAoYW1vdW50ICogYmFzaXNfcG9pbnRzKSAvIDEwMDAwYC4KLSAqKlByZWNpc2lvbiAmIFNlY3VyaXR5Kio6IEVhY2ggcmVjaXBpZW50IHJlY2VpdmVzIHN0cmljdGx5IHRoZWlyIGZsb29yLXJvdW5kZWQgc2hhcmUuClRvIHByZXZlbnQgZ2FtZWFibGUgZHVzdC1zaXBob25pbmcgZXhwbG9pdHMgKHdoZXJlIGEgZmluYWwgcmVjaXBpZW50IHdpdGggbWluaW1hbCBiYXNpcwpwb2ludHMgYWJzb3JicyByZW1haW5kZXIgZHVzdCBmcm9tIG1pY3JvLXRyYW5zYWN0aW9ucyBhdCBzY2FsZSksIGFueSBkaXZpc2lvbiByZW1haW5kZXIKaXMgTk9UIGFic29yYmVkIGJ5IHRoZSBmaW5hbCByZWNpcGllbnQ7IGluc3RlYWQgaXQgcmVtYWlucyBzYWZlbHkgaW4gdGhlIHNlbmRlcidzIGFjY291bnQuCgojIyMgUmVxdWlyZW1lbnRzCi0gYGZyb21gIG11c3QgYXV0aG9yaXplIHRoZSB0cmFuc2FjdGlvbi4KLSBDb250cmFjdCBtdXN0IG5vdCBiZSBwYXVzZWQgKGNpcmN1aXQgYnJlYWtlcikuCi0gTXVzdCBiZSB0aGUgb25seSBkaXN0cmlidXRpb24gaW4gdGhpcyBsZWRnZXIgKHJlcGxheSBwcm90ZWN0aW9uKS4AAAAKZGlzdHJpYnV0ZQAAAAAAAwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAAEBSZXR1cm5zIHRoZSBsZWRnZXIgc2VxdWVuY2Ugb2YgdGhlIGxhc3Qgc3VjY2Vzc2Z1bCBkaXN0cmlidXRpb24uAAAAGmdldF9sYXN0X2Rpc3RyaWJ1dGVfbGVkZ2VyAAAAAAAAAAAAAQAAAAQ=",
        "AAAAAAAAAHBSZXR1cm5zIHRoZSBjdW11bGF0aXZlIGFtb3VudCBvZiBhIGdpdmVuIHRva2VuIHRoYXQgaGFzIGJlZW4gZGlzdHJpYnV0ZWQKdGhyb3VnaCB0aGlzIGNvbnRyYWN0IHNpbmNlIGRlcGxveW1lbnQuAAAAFWdldF90b3RhbF9kaXN0cmlidXRlZAAAAAAAAAEAAAAAAAAABXRva2VuAAAAAAAAEwAAAAEAAAAL",
        "AAAAAAAAADlFeHRlbmRzIFRUTCBmb3IgYWxsIGNyaXRpY2FsIGNvbnRyYWN0IHN0YXRlIChhZG1pbiBvbmx5KS4AAAAAAAAIYnVtcF90dGwAAAAAAAAAAQAAA+kAAAPtAAAAAAAAB9AAAAARUmV2ZW51ZVNwbGl0RXJyb3IAAAA=",
        "AAAAAAAAALtBZG1pbi1vbmx5IHN0YXRlIG1pZ3JhdGlvbiBlbnRyeXBvaW50IChJc3N1ZSAjMTc1NSkuCgpBZHZhbmNlcyBgU3RhdGVWZXJzaW9uYCBpbiBwZXJzaXN0ZW50IHN0b3JhZ2UgdG8gYHRvX3ZlcnNpb25gLgpSZWplY3RzIGRvd25ncmFkZXMsIG5vLW9wcywgYW5kIHZlcnNpb25zIGJleW9uZCB0aGUgY29tcGlsZWQgY29uc3RhbnQuAAAAAAdtaWdyYXRlAAAAAAEAAAAAAAAACnRvX3ZlcnNpb24AAAAAAAQAAAABAAAD6QAAA+0AAAAAAAAH0AAAABFSZXZlbnVlU3BsaXRFcnJvcgAAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    name: this.txFromJSON<string>,
        version: this.txFromJSON<string>,
        author: this.txFromJSON<string>,
        init: this.txFromJSON<Result<void>>,
        deployed_version: this.txFromJSON<string>,
        upgrade_history: this.txFromJSON<Array<UpgradeRecord>>,
        mark_upgrade: this.txFromJSON<Result<void>>,
        get_admin: this.txFromJSON<Result<string>>,
        get_recipients: this.txFromJSON<Array<RecipientShare>>,
        preview_distribution: this.txFromJSON<Result<Array<DistributionPreview>>>,
        set_admin: this.txFromJSON<Result<void>>,
        propose_admin_transfer: this.txFromJSON<Result<void>>,
        accept_admin_transfer: this.txFromJSON<Result<void>>,
        cancel_admin_transfer: this.txFromJSON<Result<void>>,
        get_pending_admin: this.txFromJSON<Option<string>>,
        get_pending_admin_transfer: this.txFromJSON<Option<PendingAdminTransfer>>,
        update_recipients: this.txFromJSON<Result<void>>,
        set_paused: this.txFromJSON<Result<void>>,
        is_paused: this.txFromJSON<boolean>,
        configure_circuit_breaker: this.txFromJSON<Result<void>>,
        get_circuit_config: this.txFromJSON<CircuitConfig>,
        get_circuit_state: this.txFromJSON<CircuitState>,
        get_circuit_metrics: this.txFromJSON<CircuitMetrics>,
        force_circuit_state: this.txFromJSON<Result<void>>,
        record_circuit_failure: this.txFromJSON<Result<void>>,
        get_distribution_count: this.txFromJSON<u64>,
        set_max_distribution_amount: this.txFromJSON<Result<void>>,
        get_max_distribution_amount: this.txFromJSON<i128>,
        add_supported_asset: this.txFromJSON<Result<void>>,
        remove_supported_asset: this.txFromJSON<Result<void>>,
        get_supported_assets: this.txFromJSON<Array<string>>,
        is_asset_supported: this.txFromJSON<boolean>,
        distribute: this.txFromJSON<Result<void>>,
        get_last_distribute_ledger: this.txFromJSON<u32>,
        get_total_distributed: this.txFromJSON<i128>,
        bump_ttl: this.txFromJSON<Result<void>>,
        migrate: this.txFromJSON<Result<void>>
  }
}